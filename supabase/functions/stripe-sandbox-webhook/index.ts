import { createClient } from "npm:@supabase/supabase-js@2";

import { stripeSignatureFailure } from "./verify-signature.ts";

const SUPPORTED = new Set([
  "checkout.session.completed", "checkout.session.expired", "payment_intent.succeeded", "payment_intent.payment_failed",
  "charge.refunded", "refund.created", "refund.updated", "refund.failed",
  "charge.dispute.created", "charge.dispute.updated", "charge.dispute.closed", "charge.dispute.funds_withdrawn",
  "charge.dispute.funds_reinstated", "transfer.created", "transfer.updated", "transfer.reversed",
  "payout.created", "payout.updated", "payout.paid", "payout.failed", "payout.canceled",
]);

async function wakeWorker(event: string) {
  try {
    const origin = new URL(Deno.env.get("STRIPE_SANDBOX_WORKER_ORIGIN") ?? "");
    const secret = Deno.env.get("STRIPE_SANDBOX_WORKER_WAKE_SECRET");
    if (!secret || origin.protocol !== "https:" || origin.username || origin.password ||
        origin.pathname !== "/" || origin.search || origin.hash) return false;
    const headers: Record<string, string> = {
      "x-stripe-worker-authorization": `Bearer ${secret}`,
      "x-stripe-event-id": event,
    };
    const bypass = Deno.env.get("STRIPE_SANDBOX_WORKER_PROTECTION_BYPASS");
    if (bypass) headers["x-vercel-protection-bypass"] = bypass;
    const response = await fetch(new URL("/api/internal/stripe-sandbox/worker", origin), {
      method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(10000),
    });
    if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) return false;
    const result = await response.json();
    return result?.status === "ok";
  } catch {
    return false;
  }
}

async function handler(request: Request) {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const secret = Deno.env.get("STRIPE_SANDBOX_WEBHOOK_SECRET");
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const platform = Deno.env.get("STRIPE_SANDBOX_PLATFORM_ACCOUNT");
  if (!secret || !url || !serviceKey || !platform) return new Response(null, { status: 503 });
  const raw = new Uint8Array(await request.arrayBuffer());
  const failure = await stripeSignatureFailure(raw, request.headers.get("stripe-signature"), secret);
  if (failure) {
    console.warn(`stripe-sandbox-webhook signature rejected: ${failure}`);
    return new Response(null, { status: 401 });
  }
  let payload: { id?: unknown; type?: unknown; created?: unknown; livemode?: unknown; account?: unknown; data?: { object?: { id?: unknown } } };
  try { payload = JSON.parse(new TextDecoder().decode(raw)) as typeof payload; } catch { return new Response(null, { status: 400 }); }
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
  if (data === true && !(await wakeWorker(payload.id))) {
    console.warn("stripe-sandbox-webhook worker wake deferred");
    return Response.json({ received: true, stored: true }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  return Response.json({ received: true, stored: data === true }, { headers: { "Cache-Control": "no-store" } });
}

export default { fetch: handler };
