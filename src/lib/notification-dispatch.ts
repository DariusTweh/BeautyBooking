import { runtimeEnv } from "@/lib/runtime-env";
import { messageFor } from "@/lib/notification-message";
import { createNotificationPool } from "@/lib/notification-db";

type OutboxRow = {
  id: string;
  recipient: string;
  email: string | null;
  phone: string | null;
  channel: "email" | "sms";
  purpose: string;
  payload: Record<string, unknown>;
  attempts: number;
  provider_id: string | null;
};

class EmailQuotaExhausted extends Error {
  constructor() { super("Resend daily quota exhausted (HTTP 429)"); }
}

async function sendEmail(row: OutboxRow, env: ReturnType<typeof runtimeEnv>) {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM || !row.email) throw new Error("email provider is not configured");
  const message = messageFor(row, env.NEXT_PUBLIC_APP_ORIGIN);
  if (env.F1_DEPLOYMENT_ENV === "staging") {
    message.subject = `[Favored Staging] ${message.subject}`;
    message.text = `Favored staging test only.\n\n${message.text}`;
    message.html = `<p>Favored staging test only.</p>${message.html}`;
  }
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
      "Idempotency-Key": row.id,
    },
    body: JSON.stringify({ from: env.EMAIL_FROM, to: [row.email], reply_to: env.EMAIL_REPLY_TO, subject: message.subject, text: message.text, html: message.html }),
  });
  const payload = await response.json().catch(() => ({})) as { id?: unknown };
  if (response.status === 429) throw new EmailQuotaExhausted();
  if (!response.ok) throw new Error(`email provider returned ${response.status}`);
  if (typeof payload.id !== "string" || !payload.id) throw new Error("Email provider acceptance was missing its message ID.");
  return payload.id;
}

async function sendSms(row: OutboxRow, env: ReturnType<typeof runtimeEnv>) {
  if (env.SMS_NOTIFICATIONS_ENABLED !== "true" || !env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN || !env.TWILIO_MESSAGING_SERVICE_SID || !row.phone) {
    throw new Error("SMS provider is not enabled or recipient consent is incomplete");
  }
  const message = messageFor(row, env.NEXT_PUBLIC_APP_ORIGIN);
  const body = new URLSearchParams({ To: row.phone, MessagingServiceSid: env.TWILIO_MESSAGING_SERVICE_SID, Body: message.text });
  const authorization = Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString("base64");
  const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`, {
    method: "POST",
    headers: { Authorization: `Basic ${authorization}`, "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const payload = await response.json().catch(() => ({})) as { sid?: unknown };
  if (!response.ok) throw new Error(`SMS provider returned ${response.status}`);
  return typeof payload.sid === "string" ? payload.sid : null;
}

export async function dispatchNotifications(limit = 25) {
  const env = runtimeEnv();
  if (env.FAVORED_NOTIFICATION_DISPATCH_PAUSED === "true") {
    return { status: "paused" as const, dispatched: 0, message: "Notification dispatch is paused." };
  }
  if (!env.F1_NOTIFICATION_DATABASE_URL || !env.RESEND_API_KEY || !env.EMAIL_FROM) {
    return { status: "unconfigured" as const, dispatched: 0, message: "Notification database, Resend key and sender are required." };
  }
  const staging = env.F1_DEPLOYMENT_ENV === "staging";
  const inbox = env.FAVORED_STAGING_NOTIFICATION_INBOX;
  if (staging && !inbox) {
    return { status: "unconfigured" as const, dispatched: 0, message: "The controlled staging inbox is required." };
  }
  const pool = createNotificationPool(env, 2);
  try {
    await pool.query("select platform_ops.escalate_v1_disputes()");
    await pool.query("select platform_ops.queue_v1_credential_reminders()");
    const { rows } = await pool.query<OutboxRow>("select * from platform_ops.notification_claim($1)", [Math.max(1, Math.min(limit, 100))]);
    let dispatched = 0;
    for (let index=0; index<rows.length; index+=1) {
      const row=rows[index];
      try {
        const paused=await pool.query<{resume_at: Date | null}>(
          "select platform_ops.notification_provider_resume_at($1) as resume_at", [row.channel]);
        if (paused.rows[0]?.resume_at) {
          await pool.query("select platform_ops.notification_defer_claims($1,$2)", [[row.id],paused.rows[0].resume_at]);
          continue;
        }
        if (row.purpose === "appointment_reminder") {
          const eligibility = await pool.query<{ allowed: boolean }>("select platform_ops.reminder_send_allowed($1) as allowed", [row.id]);
          if (!eligibility.rows[0]?.allowed) continue;
        }
        if (row.payload.purpose === "slot_recovery") {
          const eligibility = await pool.query<{ allowed: boolean }>("select platform_ops.v1_recovery_send_allowed($1) as allowed", [row.id]);
          if (!eligibility.rows[0]?.allowed) continue;
        }
        if (row.payload.purpose === "credential_expiration") {
          const eligibility = await pool.query<{ allowed: boolean }>("select platform_ops.v1_credential_send_allowed($1) as allowed", [row.id]);
          if (!eligibility.rows[0]?.allowed) continue;
        }
        if (row.purpose === "group_invitation") {
          const eligibility = await pool.query<{ allowed: boolean }>("select platform_ops.group_invitation_send_allowed($1,$2) as allowed", [row.id, row.email]);
          if (!eligibility.rows[0]?.allowed) continue;
        }
        if (row.purpose === "group_payment_obligation") {
          const eligibility = await pool.query<{ allowed: boolean }>("select platform_ops.group_obligation_send_allowed($1) as allowed", [row.id]);
          if (!eligibility.rows[0]?.allowed) continue;
        }
        if (staging && (row.channel !== "email" || row.email?.toLowerCase() !== inbox?.toLowerCase())) {
          await pool.query("select platform_ops.notification_suppress_staging($1,$2)", [row.id, row.attempts]);
          continue;
        }
        const providerId = row.channel === "email" ? await sendEmail(row, env) : await sendSms(row, env);
        await pool.query("select platform_ops.notification_mark_sent($1,$2)", [row.id, providerId]);
        dispatched += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message.slice(0, 500) : "provider error";
        await pool.query("select platform_ops.notification_mark_failed($1,$2)", [row.id, message]);
        if (error instanceof EmailQuotaExhausted) {
          const resumeAt=new Date(Date.now()+24*60*60*1000);
          await pool.query("select platform_ops.notification_pause_provider($1,$2,$3)", ["email",resumeAt,"Resend daily sending allowance exhausted"]);
          const remaining=rows.slice(index+1).filter(item=>item.channel==="email").map(item=>item.id);
          if (remaining.length) await pool.query("select platform_ops.notification_defer_claims($1,$2)", [remaining,resumeAt]);
        }
      }
    }
    return { status: "ok" as const, dispatched, claimed: rows.length };
  } finally {
    await pool.end();
  }
}
