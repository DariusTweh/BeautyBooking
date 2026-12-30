import { randomUUID } from "node:crypto";
import { BookingTrustPanel } from "./trust-panels";
import Form from "next/form";
import Link from "next/link";
import { bookingDetails, bookingStatus, statusLabels } from "@/lib/bookings";
import { addDays, bookingTime, localDate, schedulingTerms } from "@/lib/booking-format";
import { bookingDate, minutesInput } from "@/lib/booking-validation";
import type { Tables } from "@/lib/database.types";
import { duration, money } from "@/lib/format";
import { sessionClient } from "@/lib/supabase";
import { loadSandboxBooking, SandboxBookingPanel } from "./sandbox-booking";
import { AcceptQuoteForm, BookingCommand, QuoteOfferForm } from "./booking-forms";

const eventLabels = {
  requested: "Request sent",
  quoted: "Quote sent and time held",
  reschedule_offered: "Alternate time offered",
  accepted: "Quote accepted and appointment confirmed",
  rescheduled: "Alternate time accepted and appointment moved",
  hold_expired: "Alternate hold expired",
  expired: "Request or hold expired",
  declined: "Request declined",
  reschedule_rejected: "Original time kept",
  cancelled: "Booking cancelled",
  in_progress: "Appointment started",
  completed: "Appointment completed",
  no_show: "Marked no-show",
} as const;

function QuoteSummary({ quote }: { quote: Tables<"booking_quotes"> }) {
  return <div className="booking-summary stack">
    <div>
      <p><strong>Quote {quote.version}</strong> · {bookingTime(quote.starts_at, quote.timezone)}</p>
      <p>{duration(quote.duration_minutes)} · {money(quote.total_cents ?? quote.labor_cents + quote.materials_cents)} quoted service price</p>
      <p className="small">{money(quote.labor_cents)} labor · {money(quote.materials_cents)} materials</p>
    </div>
    <div>
      <p><strong>Cancellation terms</strong></p>
      <p>{quote.cancellation_terms}</p>
      {quote.share_address && <p className="small">The professional shares the appointment address after confirmation.</p>}
    </div>
  </div>;
}

type Detail = Awaited<ReturnType<typeof bookingDetails>>;

async function Offer({ detail, search }: { detail: Detail; search: { date?: string; duration?: string } }) {
  const { owner, request, pending, accepted } = detail;
  if (!owner || owner.status === "suspended") return null;
  const reschedule = request.status === "confirmed";
  const client = await sessionClient();
  const today = localDate(new Date(), owner.timezone);
  const maxDate = addDays(today, 90);
  const initialDate = reschedule ? localDate(accepted?.starts_at ?? request.requested_start, owner.timezone)
    : localDate(pending?.starts_at ?? request.requested_start, owner.timezone);
  const picked = bookingDate.safeParse(search.date);
  const proposedDate = picked.success ? picked.data : initialDate;
  const day = proposedDate >= today && proposedDate <= maxDate ? proposedDate : today;
  const parsedDuration = minutesInput.safeParse(search.duration);
  const quoteDuration = reschedule ? accepted?.duration_minutes ?? request.duration_minutes
    : parsedDuration.success ? parsedDuration.data : pending?.duration_minutes ?? request.duration_minutes;
  const [result, settings] = await Promise.all([
    client.rpc("booking_owner_slots", { wanted_request: request.id, local_day: day, minutes: quoteDuration }),
    client.from("booking_settings").select("hold_minutes, cancellation_terms").eq("business_id", owner.id).maybeSingle(),
  ]);
  if (result.error || settings.error) throw new Error("Couldn't load available times.");
  const slots = (result.data ?? []).filter(({ starts_at }) => !reschedule ||
    Date.parse(starts_at) !== Date.parse(accepted?.starts_at ?? request.requested_start));

  return <section className="panel stack">
    <div>
      <h2>{reschedule ? "Propose a new time" : pending ? "Revise quote" : "Approve with a quote"}</h2>
      <p className="muted">{reschedule ? "The current appointment stays confirmed until the customer accepts an alternate time."
        : `The quote holds this time for up to ${settings.data?.hold_minutes ?? 15} minutes and expires before the appointment starts.`}</p>
    </div>
    <Form action={`/pro/calendar/${request.id}`} className="stack" key={`${day}-${quoteDuration}`}>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="offer-date">Offer date</label>
          <input id="offer-date" type="date" name="date" min={today} max={maxDate} defaultValue={day} required />
        </div>
        {!reschedule && <div className="field">
          <label htmlFor="offer-duration">Quoted duration in minutes</label>
          <input id="offer-duration" type="number" name="duration" min={5} max={1440} defaultValue={quoteDuration} required />
        </div>}
      </div>
      <button className="button secondary">Show available times</button>
    </Form>
    <p className="muted small">Times in {owner.timezone.replaceAll("_", " ")} · {duration(quoteDuration)}.</p>
    {!reschedule && <p className="small">{settings.data?.cancellation_terms ?? schedulingTerms}</p>}
    {slots.length > 0 ? <QuoteOfferForm request={request} quote={reschedule ? accepted : pending}
      reschedule={reschedule} mobile={owner.work_location_type === "mobile"} duration={quoteDuration} slots={slots} timezone={owner.timezone} operationId={randomUUID()} />
      : <p role="status">No available times on this date for the selected duration.</p>}
  </section>;
}

export async function BookingDetail({ id, professional, search, verifyingPayment }: {
  id: string; professional: boolean; verifyingPayment?: boolean; search?: { date?: string; duration?: string };
}) {
  const detail = await bookingDetails(id, professional);
  const { request, confirmed, accepted, pending, quotes, events, address } = detail;
  const now = Date.now();
  const status = bookingStatus(request, pending, now);
  const currentOffer = pending && Date.parse(pending.expires_at) > now ? pending : undefined;
  const future = !confirmed || Date.parse(confirmed.starts_at) > now;
  const started = !!confirmed && Date.parse(confirmed.starts_at) <= now;
  const ended = !!confirmed && Date.parse(confirmed.ends_at) <= now;
  const active = status === "requested" || status === "awaiting_confirmation" || status === "confirmed";
  let sandbox: Awaited<ReturnType<typeof loadSandboxBooking>> | null = null;
  let sandboxError = false;
  try {
    sandbox = await loadSandboxBooking(request, currentOffer, accepted);
  } catch (error) {
    sandboxError = true;
    console.error("[sandbox-booking-load]", error instanceof Error ? error.message.slice(0, 180) : "unknown error");
  }
  const previous = quotes.filter((quote) => quote.id !== accepted?.id && quote.id !== currentOffer?.id);
  return <>
    <Link className="back-link" href={professional ? "/pro/calendar" : "/account"}>
      {professional ? "← Back to calendar" : "← Back to your appointments"}
    </Link>
    <section className="profile-banner">
      <p className="eyebrow">{professional ? "Professional calendar" : request.business_name}</p>
      <h1>{request.service_name}</h1>
      <p className="profile-byline"><strong className="status">{statusLabels[status]}</strong></p>
      <p>{sandboxError ? "Payment status is temporarily unavailable. Refresh to retry." : sandbox?.paymentRequired && !confirmed ? "Payment required: accept the quote and pay the deposit before confirmation." : sandbox?.checkoutStarted || sandbox?.history.length ? "Booking with Stripe sandbox test payments." : "Scheduling-only booking. No payment is collected here."}</p>
    </section>
    <section className="panel stack">
      <h2>{confirmed ? "Appointment time" : "Requested time"}</h2>
      <p>{bookingTime(confirmed?.starts_at ?? request.requested_start, accepted?.timezone ?? request.timezone)}</p>
      {request.intake && <div><strong>Customer notes</strong><p className="profile-bio">{request.intake}</p></div>}
      {address && <div><strong>Appointment address</strong><p className="profile-bio">{address}</p></div>}
      {status === "requested" && <p className="muted">The professional will review this request. The time is available to other customers until a quote holds it.</p>}
      {status === "expired" && <p className="muted">The time to respond has passed. A new request can start from the professional’s booking page.</p>}
      {confirmed && accepted && <QuoteSummary quote={accepted} />}
    </section>
    {currentOffer && <section className="panel stack">
      <h2>{confirmed ? "Alternate time offered" : "Quote awaiting acceptance"}</h2>
      <p className="muted">Held until {bookingTime(currentOffer.expires_at, currentOffer.timezone)}.</p>
      <QuoteSummary quote={currentOffer} />
      {!professional && <>
        {(!sandbox?.enrolled && (!sandbox?.checkoutStarted || confirmed)) && <AcceptQuoteForm request={id} quote={currentOffer.id} reschedule={!!confirmed} />}
        {confirmed && <BookingCommand id={id} command="reject_alternate" version={currentOffer.id} label="Keep original time" />}
      </>}
    </section>}
    {sandboxError && <section className="panel stack"><h2>Payment status unavailable</h2><p role="status">We could not load the sandbox payment state. Refresh this booking; if the problem continues, support should verify the hosted payment migration and worker connection.</p></section>}
    {sandbox && <SandboxBookingPanel request={request} offer={currentOffer} accepted={accepted} state={sandbox} professional={professional} verifyingPayment={verifyingPayment} />}
    {professional && active && future && <Offer detail={detail} search={search ?? {}} />}
    {(active || status === "in_progress" || (pending && !currentOffer) || (status === "expired" && request.status !== "expired")) &&
      <section className="panel stack">
        <h2>Manage appointment</h2>
        {future && active && <details>
          <summary>{confirmed ? "Cancel appointment" : "Cancel request"}</summary>
          <BookingCommand id={id} command="cancel" label="Confirm cancellation" reason />
        </details>}
        {professional && (status === "requested" || status === "awaiting_confirmation") && <details>
          <summary>Decline request</summary><BookingCommand id={id} command="decline" label="Confirm decline" reason />
        </details>}
        {professional && !ended && status === "confirmed" && started &&
          <BookingCommand id={id} command="start" label="Mark in progress" />}
        {professional && ended && status === "confirmed" && <>
          <BookingCommand id={id} command="start" label="Mark in progress" />
          <details><summary>Mark no-show</summary><BookingCommand id={id} command="no_show" label="Confirm no-show" reason /></details>
        </>}
        {professional && status === "in_progress" && <BookingCommand id={id} command="complete" label="Mark completed" />}
        {(currentOffer || (pending && !currentOffer) || (status === "expired" && request.status !== "expired")) &&
          <BookingCommand id={id} command="refresh" label="Refresh booking status" />}
      </section>}
    {previous.length > 0 && <section className="panel stack">
      <h2>Earlier quotes</h2>
      {previous.map((quote) => <QuoteSummary key={quote.id} quote={quote} />)}
    </section>}
    <section className="panel stack">
      <h2>Booking activity</h2>
      <ol className="timeline">
        {events.map((event) => <li key={event.id}>
          <p><strong>{eventLabels[event.kind as keyof typeof eventLabels] ?? statusLabels[event.new_status]}</strong></p>
          <time dateTime={event.created_at}>{bookingTime(event.created_at, request.timezone)}</time>
          {event.reason && <p>{event.reason}</p>}
        </li>)}
      </ol>
    </section>
    <BookingTrustPanel booking={id} />
  </>;
}
