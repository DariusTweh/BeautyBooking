import { balanceMethod, balanceMethodText } from "./appointment-invoice.ts";
import { money } from "./format.ts";
import { rowId, slug as slugInput } from "./validation.ts";

function htmlEscape(value: string) {
  return value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]!));
}

export function messageFor(row: { purpose: string; payload: Record<string, unknown> }, appOrigin: string) {
  if (row.payload.purpose === "appointment_invoice") {
    const booking = rowId.safeParse(row.payload.booking_id);
    const body = row.payload.message;
    if (!booking.success || typeof body !== "string") throw new Error("Invoice notification is unavailable.");
    const path = row.payload.professional === true ? "/pro/appointments" : "/bookings";
    const url = new URL(`${path}/${booking.data}#payment`, appOrigin).href;
    return { subject: "Appointment invoice update", text: `${body} ${url}`,
      html: `<p>${htmlEscape(body)}</p><p><a href="${htmlEscape(url)}">Review the appointment invoice</a></p>` };
  }
  if (row.payload.purpose === "individual_refund" || row.payload.purpose === "dispute_escalation") {
    const id = rowId.safeParse(row.payload.case);
    if (!id.success) throw new Error("Case notification is unavailable.");
    const target = new URL(`/support/${id.data}`, appOrigin).href;
    const refundStatus: Record<string, string> = {
      authorized: "Finance authorized a cancellation refund.",
      pending: "The payment provider is processing the refund.",
      confirmed: "The payment provider confirmed the refund and Favored reconciled the remaining obligation.",
      shortfall: "The refund remains outstanding because the connected payment account has insufficient available funds.",
      review: "The refund requires finance review.",
    };
    const refund = row.payload.purpose === "individual_refund";
    const body = refund ? refundStatus[String(row.payload.state)] : "Favored escalated the case for review.";
    if (!body) throw new Error("Case notification status is unavailable.");
    return { subject: refund ? "Cancellation refund update" : "Support case update", text: `${body} ${target}`,
      html: `<p>${htmlEscape(body)}</p><p><a href="${htmlEscape(target)}">View your case</a></p>` };
  }
  if (row.payload.purpose === "credential_expiration") {
    const service = String(row.payload.service_name ?? "Your service");
    const date = typeof row.payload.expires_at === "string" ? new Date(row.payload.expires_at) : null;
    const due = date ? new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(date) : "soon";
    const body = `Your eligibility review for ${service} expires ${due}. Open Favored to review your professional checks.`;
    const target = new URL("/pro/trust", appOrigin).href;
    return { subject: "Professional credential renewal", text: `${body} ${target}`,
      html: `<p>${htmlEscape(body)}</p><p><a href="${htmlEscape(target)}">Professional checks</a></p>` };
  }
  if (row.payload.purpose === "slot_recovery") {
    const slug = slugInput.safeParse(row.payload.slug);
    const service = rowId.safeParse(row.payload.service_id);
    const opening = rowId.safeParse(row.payload.opening_id);
    const starts = new Date(String(row.payload.starts_at));
    if (!slug.success || !service.success || !opening.success || !Number.isFinite(starts.getTime())) {
      throw new Error("Opening notification is unavailable.");
    }
    const when = new Intl.DateTimeFormat("en-US", {
      dateStyle: "full", timeStyle: "short", timeZone: String(row.payload.timezone),
    }).format(starts);
    const link = new URL(`/book/${slug.data}`, appOrigin);
    link.search = new URLSearchParams({ opening: opening.data, step: "details", service: service.data,
      date: String(row.payload.local_date), time: starts.toISOString() }).toString();
    if (Array.isArray(row.payload.options)) for (const option of row.payload.options) {
      const parsed = rowId.safeParse(option);
      if (parsed.success) link.searchParams.append("extra", parsed.data);
    }
    const body = `${String(row.payload.service_name)} with ${String(row.payload.professional_name)} is available on ${when}. Availability is only guaranteed after your booking is confirmed.`;
    return { subject: "An appointment time is available", text: `${body} ${link.href}`,
      html: `<p>${htmlEscape(body)}</p><p><a href="${htmlEscape(link.href)}">View opening and book</a></p>` };
  }
  if (row.purpose === "group_invitation") {
    const token = row.payload.invite_token;
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) throw new Error("Group invitation is unavailable.");
    const url = new URL(`/groups/join/${token}`, appOrigin).href;
    const instructions = "Sign in with the email address that received this invitation.";
    return {
      subject: "You’re invited to a Favored group appointment",
      text: `${instructions} Open your invitation: ${url}`,
      html: `<p>${instructions}</p><p><a href="${htmlEscape(url)}">Open your invitation</a></p>`,
    };
  }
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
    : row.payload.kind === "rescheduled" ? "Appointment rescheduled"
    : row.payload.kind === "reschedule_offered" ? "Your professional proposed a new appointment time"
    : row.payload.kind === "quoted" ? "Booking quote ready"
    : row.payload.kind === "completed" ? "Appointment completed"
    : row.payload.phase === "deposit" ? "Booking deposit received"
    : row.payload.phase === "balance" ? "Booking balance paid"
    : undefined;
  const followup = row.payload.reminder_kind === "review" ? "Review your appointment"
    : row.payload.reminder_kind === "rebooking" ? "Book another appointment"
    : row.payload.reminder_kind === "rewards" ? "Favored Rewards progress"
    : row.payload.reminder_kind === "group_pending_selection" ? "Choose your group service"
    : row.payload.reminder_kind === "group_pending_consent" ? "Review your group appointment terms"
    : row.payload.reminder_kind === "group_pending_payment" ? "Group Checkout reminder"
    : row.payload.reminder_kind === "deposit" ? "Appointment deposit reminder" : undefined;
  const subject = lifecycle ?? followup ?? names[row.purpose] ?? "Favored booking update";
  const reference = String(row.payload.booking_id ?? row.payload.group_event_id ?? row.payload.review_id ?? "your booking");
  const booking = rowId.safeParse(row.payload.booking_id);
  const group = rowId.safeParse(row.payload.group_event_id);
  const destination = booking.success ? `/${row.payload.professional === true ? "pro/appointments" : "bookings"}/${booking.data}` : group.success ? `/groups/${group.data}` : null;
  const url = new URL(destination ?? "/", appOrigin).href;
  if (booking.success && typeof row.payload.invoice_outstanding === "number" && Array.isArray(row.payload.invoice_methods)) {
    const methods = row.payload.invoice_methods.flatMap(method => {
      const parsed = balanceMethod.safeParse(method);
      return parsed.success ? [parsed.data] : [];
    });
    const path = row.payload.invoice_professional === true ? "/pro/appointments" : "/bookings";
    const invoiceUrl = new URL(`${path}/${booking.data}#payment`, appOrigin).href;
    const body = `${subject}. Remaining balance ${money(row.payload.invoice_outstanding)}. Accepted methods include ${balanceMethodText(methods)}.`;
    return { subject, text: `${body} ${invoiceUrl}`,
      html: `<p>${htmlEscape(body)}</p><p><a href="${htmlEscape(invoiceUrl)}">Review the appointment invoice</a></p>` };
  }
  if (row.purpose === "group_payment_obligation" && group.success) {
    const phase = row.payload.phase === "balance" ? "balance" : "deposit";
    const body = `You have a group appointment ${phase} to review. Sign in to check the amount and payment options.`;
    return {
      subject: `Group appointment ${phase} reminder`,
      text: `${body} ${url}`,
      html: `<p>${body}</p><p><a href="${htmlEscape(url)}">Review your payment</a></p>`,
    };
  }
  if (row.purpose === "appointment_reminder" && typeof row.payload.reminder_text === "string") {
    const body = row.payload.reminder_text;
    const optional = ["review", "rebooking", "rewards"].includes(String(row.payload.reminder_kind));
    const preferenceUrl = new URL("/account#email-preferences", appOrigin).href;
    return {
      subject,
      text: `${body}\n\nReview your appointment: ${url}${optional ? `\nManage after-visit emails: ${preferenceUrl}` : ""}`,
      html: `<p>${htmlEscape(body).replaceAll("\n", "<br />")}</p><p><a href="${htmlEscape(url)}">Review your appointment</a></p>${optional ? `<p><a href="${htmlEscape(preferenceUrl)}">Manage after-visit emails</a></p>` : ""}`,
    };
  }
  if (row.payload.kind === "quoted" && booking.success) {
    const link = new URL(`/bookings/${booking.data}`, appOrigin).href;
    const instructions = "Sign in with the account you used to book to review your quote and pay any required deposit.";
    return {
      subject,
      text: `${subject}. ${instructions} ${link}`,
      html: `<p>${htmlEscape(subject)}.</p><p>${instructions}</p><p><a href="${htmlEscape(link)}">Review your quote</a></p>`,
    };
  }
  if (row.purpose === "reschedule" && destination && typeof row.payload.message === "string") {
    const body = row.payload.message;
    return { subject, text: `${body} ${url}`,
      html: `<p>${htmlEscape(body)}</p><p><a href="${htmlEscape(url)}">Review the appointment</a></p>` };
  }
  if (destination) return {
    subject,
    text: `${subject}. Sign in to review the details: ${url}`,
    html: `<p>${htmlEscape(subject)}.</p><p><a href="${htmlEscape(url)}">Sign in to review the details</a></p>`,
  };
  const text = `${subject}. Reference: ${reference}. Sign in to Favored to review the details.`;
  return { subject, text, html: `<p>${htmlEscape(subject)}.</p><p>Reference: ${htmlEscape(reference)}.</p><p>Sign in to review the details.</p>` };
}
