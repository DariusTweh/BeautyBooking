import { Pool, type PoolClient } from "pg";
import { runtimeEnv } from "@/lib/runtime-env";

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

function htmlEscape(value: string) {
  return value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]!));
}

function messageFor(row: OutboxRow) {
  const names: Record<string, string> = {
    confirmation: "Booking confirmed",
    cancellation: "Booking cancellation update",
    reschedule: "Booking schedule update",
    modification: "Booking modification update",
    payment_status: "Payment status update",
    finance_review: "Finance review update",
  };
  const subject = names[row.purpose] ?? "Beauty booking update";
  const reference = String(row.payload.booking_id ?? row.payload.group_event_id ?? row.payload.review_id ?? "your booking");
  const text = `${subject}. Reference: ${reference}. Sign in to Beauty Booking to review the details.`;
  return { subject, text, html: `<p>${htmlEscape(subject)}.</p><p>Reference: ${htmlEscape(reference)}.</p><p>Sign in to review the details.</p>` };
}

async function sendEmail(row: OutboxRow, env: ReturnType<typeof runtimeEnv>) {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM || !row.email) throw new Error("email provider is not configured");
  const message = messageFor(row);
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
  if (!response.ok) throw new Error(`email provider returned ${response.status}`);
  return typeof payload.id === "string" ? payload.id : null;
}

async function sendSms(row: OutboxRow, env: ReturnType<typeof runtimeEnv>) {
  if (env.SMS_NOTIFICATIONS_ENABLED !== "true" || !env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN || !env.TWILIO_MESSAGING_SERVICE_SID || !row.phone) {
    throw new Error("SMS provider is not enabled or recipient consent is incomplete");
  }
  const message = messageFor(row);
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

async function claim(client: PoolClient, limit: number) {
  await client.query("begin");
  const { rows } = await client.query<OutboxRow>(`
    select o.id,o.recipient,u.email,p.phone_e164 as phone,o.channel,o.purpose,o.payload,o.attempts
    from platform_ops.notification_outbox o
    join auth.users u on u.id=o.recipient
    left join platform_ops.notification_preferences p on p.user_id=o.recipient
    where (o.status in ('queued','failed') or (o.status='sending' and o.updated_at<clock_timestamp()-interval '10 minutes'))
      and o.next_attempt_at<=clock_timestamp() and o.attempts<8
    order by o.created_at for update of o skip locked limit $1`, [limit]);
  if (rows.length) {
    await client.query(`update platform_ops.notification_outbox set status='sending',attempts=attempts+1,updated_at=clock_timestamp() where id=any($1::uuid[])`, [rows.map(row => row.id)]);
  }
  await client.query("commit");
  return rows;
}

export async function dispatchNotifications(limit = 25) {
  const env = runtimeEnv();
  if (!env.F1_NOTIFICATION_DATABASE_URL || !env.RESEND_API_KEY || !env.EMAIL_FROM) {
    return { status: "unconfigured" as const, dispatched: 0, message: "Notification database, Resend key and sender are required." };
  }
  const pool = new Pool({ connectionString: env.F1_NOTIFICATION_DATABASE_URL, max: 2, connectionTimeoutMillis: 5_000 });
  const client = await pool.connect();
  try {
    const rows = await claim(client, Math.max(1, Math.min(limit, 100)));
    let dispatched = 0;
    for (const row of rows) {
      try {
        const providerId = row.channel === "email" ? await sendEmail(row, env) : await sendSms(row, env);
        await client.query(`update platform_ops.notification_outbox set status='sent',provider_id=coalesce($2,provider_id),sent_at=clock_timestamp(),updated_at=clock_timestamp(),last_error=null where id=$1`, [row.id, providerId]);
        dispatched += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message.slice(0, 500) : "provider error";
        await client.query(`update platform_ops.notification_outbox set status='failed',last_error=$2,next_attempt_at=clock_timestamp()+make_interval(mins=>least(60,power(2,attempts)::integer)),updated_at=clock_timestamp() where id=$1`, [row.id, message]);
      }
    }
    return { status: "ok" as const, dispatched, claimed: rows.length };
  } finally {
    client.release();
    await pool.end();
  }
}
