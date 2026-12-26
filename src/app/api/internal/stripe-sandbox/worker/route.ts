import { timingSafeEqual } from "node:crypto";
import { wakeBookingWorkers } from "@/lib/booking-background";
import { runSandboxTick } from "@/lib/stripe-sandbox/worker";
import { assertSandboxPlatform, sandboxConfig, stripeClient } from "@/lib/stripe-sandbox/config";
import { one, sandboxDb } from "@/lib/stripe-sandbox/store";
import { runtimeEnv } from "@/lib/runtime-env";

export const runtime = "nodejs";

export async function POST(request: Request) {
  let env;
  try { env = runtimeEnv(); } catch (error) {
    console.error("Stripe sandbox worker deployment configuration invalid", error instanceof Error ? error.message : "Unknown configuration error");
    return new Response(null, { status: 503 });
  }
  const event = request.headers.get("x-stripe-event-id");
  const authorization = Buffer.from(request.headers.get("x-stripe-worker-authorization") ?? "");
  const secrets = [env.STRIPE_WORKER_CRON_SECRET, event ? process.env.STRIPE_SANDBOX_WORKER_WAKE_SECRET : undefined];
  const authorized = secrets.some(secret => {
    if (!secret) return false;
    const expected = Buffer.from(`Bearer ${secret}`);
    return expected.length === authorization.length && timingSafeEqual(expected, authorization);
  });
  if (!authorized) return new Response(null, { status: 401 });
  let config: ReturnType<typeof sandboxConfig>;
  try { config = sandboxConfig(); } catch (error) {
    console.error("Stripe sandbox worker payment configuration invalid", error instanceof Error ? error.message : "Unknown configuration error");
    return new Response(null, { status: 503 });
  }
  if (!config) return new Response(null, { status: 404 });
  try {
    if (event && !/^evt_[a-zA-Z0-9_]{3,255}$/.test(event)) return new Response(null, { status: 400 });
    const stripe = stripeClient(config);
    await assertSandboxPlatform(stripe, config);
    const { result, processed } = await sandboxDb(config, async db => {
      const result = await runSandboxTick(db, stripe, config);
      const processed = !event || Boolean(await one(db,
        "select 1 from stripe_sandbox.inbox where id=$1 and processed_at is not null", [event]));
      return { result, processed };
    });
    wakeBookingWorkers();
    if (!processed) return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
    return Response.json({ status: "ok", ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
