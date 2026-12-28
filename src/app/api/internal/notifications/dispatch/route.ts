import { dispatchNotifications } from "@/lib/notification-dispatch";
import { runtimeEnv } from "@/lib/runtime-env";
import { reportOperationalError } from "@/lib/observability";

export const runtime = "nodejs";

export async function POST(request: Request) {
  let env;
  try { env = runtimeEnv(); } catch { return new Response(null, { status: 503 }); }
  const configured = env.F1_CRON_SECRET;
  // Keep the app credential separate from the standard Authorization header,
  // which Vercel Deployment Protection may consume before forwarding a request.
  const authorization = request.headers.get("x-notification-authorization") ?? request.headers.get("authorization");
  if (!configured || authorization !== `Bearer ${configured}`) {
    const response = new Response(null, { status: 401 });
    return response;
  }
  if (env.FAVORED_NOTIFICATION_DISPATCH_PAUSED === "true") {
    return Response.json({ status: "paused", dispatched: 0 }, { headers: { "Cache-Control": "no-store" } });
  }
  try {
    const result = await dispatchNotifications();
    return Response.json(result, { status: result.status === "unconfigured" ? 503 : 200, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    await reportOperationalError("notification_dispatch_failed", error);
    return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
