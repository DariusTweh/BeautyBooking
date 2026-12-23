type Bucket = { count: number; resetAt: number };

// This is a bounded, best-effort edge guard. Vercel Firewall and/or a shared
// Redis limiter remains required for multi-instance production enforcement.
const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 10_000;

export function requestLimit(key: string, limit: number, windowMs = 60_000, now = Date.now()) {
  const previous = buckets.get(key);
  const bucket = !previous || previous.resetAt <= now
    ? { count: 0, resetAt: now + windowMs }
    : previous;
  bucket.count += 1;
  buckets.set(key, bucket);
  if (buckets.size > MAX_BUCKETS) {
    for (const [candidate, value] of buckets) {
      if (value.resetAt <= now) buckets.delete(candidate);
      if (buckets.size <= MAX_BUCKETS) break;
    }
  }
  return {
    allowed: bucket.count <= limit,
    remaining: Math.max(limit - bucket.count, 0),
    resetAt: bucket.resetAt,
  };
}

export function requestLimitKey(request: { headers: { get(name: string): string | null }; nextUrl: { pathname: string } }) {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const real = request.headers.get("x-real-ip")?.trim();
  return `${forwarded || real || "unknown"}:${request.nextUrl.pathname}`;
}

type DistributedResult = ReturnType<typeof requestLimit> & { source: "local" | "upstash" };

function distributedConfig() {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  return url && token ? { url: url.replace(/\/$/, ""), token } : null;
}

async function digestKey(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Shared limiter for hosted multi-instance deployments. Upstash's pipeline
 * makes the increment and expiry one network operation; if the provider is
 * unavailable we retain the bounded local guard rather than silently removing
 * protection. Local development never requires Redis.
 */
export async function requestLimitDistributed(key: string, limit: number, windowMs = 60_000, now = Date.now()): Promise<DistributedResult> {
  const config = distributedConfig();
  if (!config) return { ...requestLimit(key, limit, windowMs, now), source: "local" };
  const windowSeconds = Math.max(1, Math.ceil(windowMs / 1000));
  const hashed = await digestKey(`beauty-booking:${key}`);
  try {
    const response = await fetch(`${config.url}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
      body: JSON.stringify([["INCR", `rl:${hashed}`], ["EXPIRE", `rl:${hashed}`, windowSeconds]]),
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`rate limiter returned ${response.status}`);
    const result = await response.json() as Array<{ result?: number }>;
    const count = Number(result?.[0]?.result);
    if (!Number.isSafeInteger(count) || count < 1) throw new Error("rate limiter returned an invalid count");
    const resetAt = now + windowMs;
    return { allowed: count <= limit, remaining: Math.max(limit - count, 0), resetAt, source: "upstash" };
  } catch {
    return { ...requestLimit(key, limit, windowMs, now), source: "local" };
  }
}
