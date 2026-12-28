import { runtimeEnv } from "@/lib/runtime-env";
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
    appointment_reminder: "Appointment reminder",
  };
  const lifecycle = row.payload.kind === "requested" ? "Booking requested"
    : row.payload.kind === "group_confirmed" ? "Group booking confirmed"
    : row.payload.kind === "group_place_cancelled" ? "Group appointment cancellation"
    : row.payload.kind === "group_appointment_changed" ? "Group appointment changed"
    : row.payload.kind === "group_payment_received" ? "Group payment received"
    : row.payload.kind === "group_refund_status" ? "Group refund update"
    : row.payload.kind === "quoted" ? "Booking quote ready"
    : row.payload.kind === "completed" ? "Appointment completed"
    : row.payload.phase === "deposit" ? "Booking deposit received"
    : row.payload.phase === "balance" ? "Booking balance paid"
    : undefined;
  const reminder = row.purpose === "appointment_reminder" && typeof row.payload.reminder_text === "string"
    ? row.payload.reminder_text : null;
  const followup = row.payload.reminder_kind === "review" ? "Review your appointment"
    : row.payload.reminder_kind === "rebooking" ? "Book another appointment"
    : row.payload.reminder_kind === "rewards" ? "Favored Rewards progress"
    : row.payload.reminder_kind === "deposit" ? "Appointment deposit reminder" : undefined;
  const subject = lifecycle ?? followup ?? names[row.purpose] ?? "Favored booking update";
  const reference = String(row.payload.booking_id ?? row.payload.group_event_id ?? row.payload.review_id ?? "your booking");
  if (reminder) {
    return {
      subject,
      text: `${reminder}\n\nReference: ${reference}. Sign in to Favored to review the details.`,
      html: `<p>${htmlEscape(reminder).replaceAll("\n", "<br />")}</p><p>Reference: ${htmlEscape(reference)}.</p><p>Sign in to Favored to review the details.</p>`,
    };
  }
  const text = `${subject}. Reference: ${reference}. Sign in to Favored to review the details.`;
  return { subject, text, html: `<p>${htmlEscape(subject)}.</p><p>Reference: ${htmlEscape(reference)}.</p><p>Sign in to review the details.</p>` };
}

async function sendEmail(row: OutboxRow, env: ReturnType<typeof runtimeEnv>) {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM || !row.email) throw new Error("email provider is not configured");
  const message = messageFor(row);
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
  if (!response.ok) throw new Error(`email provider returned ${response.status}`);
  if (typeof payload.id !== "string" || !payload.id) throw new Error("Email provider acceptance was missing its message ID.");
  return payload.id;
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

export async function dispatchNotifications(limit = 25) {
  const env = runtimeEnv();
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
    const { rows } = await pool.query<OutboxRow>("select * from platform_ops.notification_claim($1)", [Math.max(1, Math.min(limit, 100))]);
    let dispatched = 0;
    for (const row of rows) {
      try {
        if (row.purpose === "appointment_reminder") {
          const eligibility = await pool.query<{ allowed: boolean }>("select platform_ops.reminder_send_allowed($1) as allowed", [row.id]);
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
      }
    }
    return { status: "ok" as const, dispatched, claimed: rows.length };
  } finally {
    await pool.end();
  }
}
