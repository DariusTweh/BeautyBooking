import { dispatchNotifications } from "@/lib/notification-dispatch";
import { runtimeEnv } from "@/lib/runtime-env";
import { reportOperationalError } from "@/lib/observability";

export const runtime = "nodejs";

export async function POST(request: Request) {
  let env;
  try { env = runtimeEnv(); } catch (error) {
    const response = new Response(null, { status: 503 });
    response.headers.set("x-notification-error-stage", "runtime-env");
    response.headers.set("x-notification-env-debug", error instanceof Error ? error.message.slice(0, 240) : "unknown");
    return response;
  }
  const configured = env.F1_CRON_SECRET;
  // Keep the app credential separate from the standard Authorization header,
  // which Vercel Deployment Protection may consume before forwarding a request.
  const authorization = request.headers.get("x-notification-authorization") ?? request.headers.get("authorization");
  if (!configured || authorization !== `Bearer ${configured}`) {
    // Temporary diagnostics are deliberately limited to presence/length and are
    // removed after the hosted auth path is verified. Never return secret data.
    const response = new Response(null, { status: 401 });
    response.headers.set("x-notification-auth-debug", JSON.stringify({
      configuredPresent: Boolean(configured),
      configuredLength: configured?.length ?? 0,
      receivedPresent: Boolean(authorization),
      receivedLength: authorization?.length ?? 0,
      headerSource: request.headers.has("x-notification-authorization") ? "custom" : request.headers.has("authorization") ? "standard" : "none",
    }));
    return response;
  }
  try {
    const result = await dispatchNotifications();
    return Response.json(result, { status: result.status === "unconfigured" ? 503 : 200, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    await reportOperationalError("notification_dispatch_failed", error);
    const response = new Response(null, { status: 503, headers: { "Cache-Control": "no-store", "x-notification-error-stage": "dispatch" } });
    const diagnostic = error && typeof error === "object" ? error as { message?: unknown; detail?: unknown; hint?: unknown; code?: unknown } : {};
    const message = JSON.stringify({
      message: typeof diagnostic.message === "string" ? diagnostic.message.replace(/postgres(?:ql)?:\/\/[^\s]+/gi, "postgres://[redacted]").slice(0, 180) : "unknown",
      detail: typeof diagnostic.detail === "string" ? diagnostic.detail.slice(0, 180) : null,
      hint: typeof diagnostic.hint === "string" ? diagnostic.hint.slice(0, 120) : null,
      code: typeof diagnostic.code === "string" ? diagnostic.code : null,
    });
    response.headers.set("x-notification-dispatch-debug", message);
    return response;
  }
}
