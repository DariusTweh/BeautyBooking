import { runtimeEnv } from "@/lib/runtime-env";

type ErrorContext = { event_id?: string; type?: string };

/** Sends redacted operational failures to the configured monitoring sink. */
export async function reportOperationalError(code: string, error: unknown, context: ErrorContext = {}) {
  const env = runtimeEnv();
  if (!env.F2_ERROR_INGEST_URL) return false;
  const reason = typeof error === "object" && error !== null && "code" in error &&
    typeof error.code === "string" && /^[A-Z0-9]{5}$/.test(error.code) ? error.code : "operational_error";
  const eventId = context.event_id && /^msg_[A-Za-z0-9]{1,100}$/.test(context.event_id) ? context.event_id : undefined;
  const eventType = context.type && /^email\.[a-z_]{1,40}$/.test(context.type) ? context.type : undefined;
  try {
    const response = await fetch(env.F2_ERROR_INGEST_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(env.F2_ERROR_INGEST_TOKEN ? { Authorization: `Bearer ${env.F2_ERROR_INGEST_TOKEN}` } : {}),
      },
      body: JSON.stringify({
        service: "beauty-booking", environment: env.F1_DEPLOYMENT_ENV, code, message: reason,
        context: { event_id: eventId, type: eventType },
      }),
      cache: "no-store",
    });
    return response.ok;
  } catch {
    return false;
  }
}
