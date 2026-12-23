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
