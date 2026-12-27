import { rowId } from "./validation.ts";

function htmlEscape(value: string) {
  return value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]!));
}

export function messageFor(row: { purpose: string; payload: Record<string, unknown> }, appOrigin: string) {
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
    : row.payload.kind === "quoted" ? "Booking quote ready"
    : row.payload.kind === "completed" ? "Appointment completed"
    : row.payload.phase === "deposit" ? "Booking deposit received"
    : row.payload.phase === "balance" ? "Booking balance paid"
    : undefined;
  const subject = lifecycle ?? names[row.purpose] ?? "Beauty booking update";
  const reference = String(row.payload.booking_id ?? row.payload.group_event_id ?? row.payload.review_id ?? "your booking");
  const booking = rowId.safeParse(row.payload.booking_id);
  if (row.purpose === "appointment_reminder" && typeof row.payload.reminder_text === "string") {
    const body = row.payload.reminder_text;
    const url = booking.success ? new URL(`/bookings/${booking.data}`, appOrigin).href : appOrigin;
    return {
      subject,
      text: `${body}\n\nReview your appointment: ${url}`,
      html: `<p>${htmlEscape(body).replaceAll("\n", "<br />")}</p><p><a href="${htmlEscape(url)}">Review your appointment</a></p>`,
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
  const text = `${subject}. Reference: ${reference}. Sign in to Favored to review the details.`;
  return { subject, text, html: `<p>${htmlEscape(subject)}.</p><p>Reference: ${htmlEscape(reference)}.</p><p>Sign in to review the details.</p>` };
}
