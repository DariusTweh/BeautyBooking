import { Pool } from "pg";
import { runtimeEnv } from "@/lib/runtime-env";
import { reportOperationalError } from "@/lib/observability";
import { validResendSignature } from "@/lib/resend-webhook";

export const runtime = "nodejs";

export async function POST(request: Request) {
  let env;
  try { env = runtimeEnv(); } catch { return new Response(null, { status: 503 }); }
  if (!env.RESEND_WEBHOOK_SECRET || !env.F1_NOTIFICATION_DATABASE_URL) return new Response(null, { status: 503 });
  const raw = await request.text();
  const id = request.headers.get("svix-id") ?? "";
  const timestamp = request.headers.get("svix-timestamp") ?? "";
  const signature = request.headers.get("svix-signature") ?? "";
  if (!validResendSignature(raw, id, timestamp, signature, env.RESEND_WEBHOOK_SECRET)) return new Response(null, { status: 401 });
  let payload: { type?: string; data?: Record<string, unknown> };
  try { payload = JSON.parse(raw) as typeof payload; } catch { return new Response(null, { status: 400 }); }
  const type = typeof payload.type === "string" ? payload.type : "unknown";
  const providerId = typeof payload.data?.email_id === "string" ? payload.data.email_id :
    typeof payload.data?.id === "string" ? payload.data.id : null;
  const pool = new Pool({ connectionString: env.F1_NOTIFICATION_DATABASE_URL, max: 1, connectionTimeoutMillis: 5_000 });
  try {
    await pool.query("select platform_ops.record_notification_delivery($1,$2,$3,$4::jsonb,$5)", [
      "resend", id, type, JSON.stringify({ provider_id: providerId, payload }), new Date(Number(timestamp) * 1000),
    ]);
    if (providerId) {
      const failed = type.includes("bounced") || type.includes("complained") || type.includes("failed");
      await pool.query(`update platform_ops.notification_outbox
        set status=case when $2 then 'failed' else 'sent' end,
            last_error=case when $2 then $3 else null end,updated_at=clock_timestamp()
        where provider_id=$1`, [providerId, failed, failed ? `Resend delivery event: ${type}` : null]);
      if (failed) await pool.query("select platform_ops.raise_alert($1,$2,$3,$4::jsonb,$5)", [
        "warning", "notification_delivery_failed", `Resend reported ${type}.`, JSON.stringify({ provider_id: providerId, event_id: id }), `resend:${providerId}`,
      ]);
    }
    return Response.json({ received: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    await reportOperationalError("resend_webhook_failed", error, { event_id: id, type });
    return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
  } finally {
    await pool.end();
  }
}
