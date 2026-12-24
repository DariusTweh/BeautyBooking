import { createClient } from "npm:@supabase/supabase-js@2";

const MAX_AGE_SECONDS = 300;
const SUPPORTED = new Set([
  "checkout.session.completed", "checkout.session.expired", "payment_intent.succeeded", "payment_intent.payment_failed",
  "charge.refunded", "refund.created", "refund.updated", "refund.failed",
  "charge.dispute.created", "charge.dispute.updated", "charge.dispute.closed", "charge.dispute.funds_withdrawn",
  "charge.dispute.funds_reinstated", "transfer.created", "transfer.updated", "transfer.reversed",
  "payout.created", "payout.updated", "payout.paid", "payout.failed", "payout.canceled",
]);

function decodedSecret(value: string) {
  const encoded = value.startsWith("whsec_") ? value.slice(6) : value;
  const binary = atob(encoded);
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

function hexBytes(value: string) {
  if (!/^[0-9a-f]{64}$/i.test(value)) throw new Error("Invalid signature");
  const result = new Uint8Array(32);
  for (let index = 0; index < result.length; index += 1) result[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  return result;
}

function bytesEqual(left: Uint8Array, right: Uint8Array) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left[index] ^ right[index];
  return difference === 0;
}

async function validSignature(raw: string, header: string, secret: string) {
  try {
    const values = header.split(",");
    const timestamp = values.find(value => value.startsWith("t="))?.slice(2) ?? "";
    const signatures = values.filter(value => value.startsWith("v1=")).map(value => value.slice(3));
    const seconds = Number(timestamp);
    if (!timestamp || !Number.isFinite(seconds) || Math.abs(Date.now() / 1000 - seconds) > MAX_AGE_SECONDS) return false;
    const key = await crypto.subtle.importKey("raw", decodedSecret(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const expected = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${raw}`)));
    return signatures.some(value => bytesEqual(hexBytes(value), expected));
  } catch { return false; }
}

async function handler(request: Request) {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const secret = Deno.env.get("STRIPE_SANDBOX_WEBHOOK_SECRET");
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const platform = Deno.env.get("STRIPE_SANDBOX_PLATFORM_ACCOUNT");
  if (!secret || !url || !serviceKey || !platform) return new Response(null, { status: 503 });
  const raw = await request.text();
  if (!(await validSignature(raw, request.headers.get("stripe-signature") ?? "", secret))) return new Response(null, { status: 401 });
  let payload: { id?: unknown; type?: unknown; created?: unknown; livemode?: unknown; account?: unknown; data?: { object?: { id?: unknown } } };
  try { payload = JSON.parse(raw) as typeof payload; } catch { return new Response(null, { status: 400 }); }
  if (payload.livemode !== false || typeof payload.id !== "string" || !payload.id.startsWith("evt_") ||
      typeof payload.type !== "string" || !SUPPORTED.has(payload.type) || typeof payload.created !== "number" ||
      typeof payload.data?.object?.id !== "string") return new Response(null, { status: 400 });
  const account = typeof payload.account === "string" ? payload.account : platform;
  const supabase = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await supabase.rpc("stripe_sandbox_webhook_ingest", {
    provider_event: payload.id,
    event_kind: payload.type,
    account_id: account,
    object_id: payload.data.object.id,
    provider_created: payload.created,
    platform_account: platform,
  });
  if (error) return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
  return Response.json({ received: true, stored: data === true }, { headers: { "Cache-Control": "no-store" } });
}

export default { fetch: handler };
