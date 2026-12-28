import { createClient } from "npm:@supabase/supabase-js@2";

const MAX_AGE_SECONDS = 300;

function decodedSecret(value: string) {
  const encoded = value.startsWith("whsec_") ? value.slice(6) : value;
  const binary = atob(encoded);
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

function bytesEqual(left: Uint8Array, right: Uint8Array) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left[index] ^ right[index];
  return difference === 0;
}

async function validSignature(raw: string, id: string, timestamp: string, header: string, secret: string) {
  try {
    const seconds = Number(timestamp);
    if (!id || !Number.isFinite(seconds) || Math.abs(Date.now() / 1000 - seconds) > MAX_AGE_SECONDS) return false;
    const key = await crypto.subtle.importKey("raw", decodedSecret(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const input = new TextEncoder().encode(`${id}.${timestamp}.${raw}`);
    const expected = new Uint8Array(await crypto.subtle.sign("HMAC", key, input));
    return header.split(" ").some(value => {
      const encoded = value.replace(/^v1,/, "");
      const binary = atob(encoded);
      return bytesEqual(Uint8Array.from(binary, character => character.charCodeAt(0)), expected);
    });
  } catch {
    return false;
  }
}

async function handler(request: Request) {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const secret = Deno.env.get("RESEND_WEBHOOK_SECRET");
  const url = Deno.env.get("SUPABASE_URL");
  let serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!serviceKey) {
    try {
      const secretKeys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}") as Record<string, unknown>;
      serviceKey = typeof secretKeys.default === "string" ? secretKeys.default : undefined;
    } catch {
      serviceKey = undefined;
    }
  }
  if (!secret || !url || !serviceKey) return new Response(null, { status: 503 });

  const raw = await request.text();
  const id = request.headers.get("svix-id") ?? "";
  const timestamp = request.headers.get("svix-timestamp") ?? "";
  const signature = request.headers.get("svix-signature") ?? "";
  if (!(await validSignature(raw, id, timestamp, signature, secret))) return new Response(null, { status: 401 });

  let payload: { type?: string; created_at?: unknown; data?: Record<string, unknown> };
  try { payload = JSON.parse(raw) as typeof payload; } catch { return new Response(null, { status: 400 }); }
  if (!payload || typeof payload !== "object") return new Response(null, { status: 400 });
  const eventTime = typeof payload.created_at === "string" ? Date.parse(payload.created_at) : NaN;
  const occurred = new Date(Number.isFinite(eventTime) ? eventTime : Number(timestamp) * 1000);
  const type = typeof payload.type === "string" ? payload.type : "unknown";
  const providerId = typeof payload.data?.email_id === "string" ? payload.data.email_id :
    typeof payload.data?.id === "string" ? payload.data.id : null;
  const supabase = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await supabase.rpc("resend_webhook_ingest", {
    provider_event: id,
    event_kind: type,
    details: { provider_id: providerId },
    occurred: occurred.toISOString(),
  });
  if (error) return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
  return Response.json({ received: true }, { headers: { "Cache-Control": "no-store" } });
}

export default { fetch: handler };
