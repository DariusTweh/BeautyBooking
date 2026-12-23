import { runtimeEnv } from "@/lib/runtime-env";

type ErrorContext = Record<string, unknown>;

/** Sends redacted operational failures to the configured monitoring sink. */
export async function reportOperationalError(code: string, error: unknown, context: ErrorContext = {}) {
  const env = runtimeEnv();
  if (!env.F2_ERROR_INGEST_URL) return false;
  const message = error instanceof Error ? error.message.slice(0, 500) : "Unknown operational error";
  try {
    const response = await fetch(env.F2_ERROR_INGEST_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(env.F2_ERROR_INGEST_TOKEN ? { Authorization: `Bearer ${env.F2_ERROR_INGEST_TOKEN}` } : {}),
      },
      body: JSON.stringify({ service: "beauty-booking", environment: env.F1_DEPLOYMENT_ENV, code, message, context }),
      cache: "no-store",
    });
    return response.ok;
  } catch {
    return false;
  }
}
