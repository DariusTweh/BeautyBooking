import { runSandboxTick } from "@/lib/stripe-sandbox/worker";
import { assertSandboxPlatform, sandboxConfig, stripeClient } from "@/lib/stripe-sandbox/config";
import { sandboxDb } from "@/lib/stripe-sandbox/store";
import { runtimeEnv } from "@/lib/runtime-env";

export const runtime = "nodejs";

export async function POST(request: Request) {
  let env;
  try { env = runtimeEnv(); } catch { return new Response(null, { status: 503 }); }
  const configured = env.STRIPE_WORKER_CRON_SECRET;
  const authorization = request.headers.get("x-stripe-worker-authorization");
  if (!configured || authorization !== `Bearer ${configured}`) return new Response(null, { status: 401 });
  let config: ReturnType<typeof sandboxConfig>;
  try { config = sandboxConfig(); } catch { return new Response(null, { status: 503 }); }
  if (!config) return new Response(null, { status: 404 });
  try {
    const stripe = stripeClient(config);
    await assertSandboxPlatform(stripe, config);
    const result = await sandboxDb(config, db => runSandboxTick(db, stripe, config));
    return Response.json({ status: "ok", ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
