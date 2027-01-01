import { ReleasedDeposit } from "./released-deposit";
import { appointmentInvoice, defaultBalanceMethods } from "@/lib/appointment-invoice";
import { IndividualAppointmentInvoice } from "./appointment-invoice";
import { WelcomeReward } from "./welcome-reward";
import { guidanceLines } from "@/lib/booking-guidance";
import { randomUUID } from "node:crypto";
import { CalendarCheck, CalendarClock, CalendarDays } from "lucide-react";
import styles from "./booking-detail.module.css";
import { sandboxCancellation } from "@/lib/booking-payment-copy";
import { loadAppointmentFunds } from "@/lib/stripe-sandbox/appointment-funds";
import { Button } from "./aveeya/Button";
import { ShareLink } from "./workspace/share-link";
import { sandboxConfig } from "@/lib/stripe-sandbox/config";
import { runtimeEnv } from "@/lib/runtime-env";
import { BookingTrustPanel } from "./trust-panels";
import Form from "next/form";
import Link from "next/link";
import { bookingDetails, bookingStatus, statusLabels } from "@/lib/bookings";
import { addDays, bookingTime, clientReference, localDate, policyDeadlines, schedulingTerms } from "@/lib/booking-format";
import { bookingDate, minutesInput } from "@/lib/booking-validation";
import type { Tables } from "@/lib/database.types";
import { duration, money } from "@/lib/format";
import { rowId } from "@/lib/validation";
import { sessionClient } from "@/lib/supabase";
import { loadSandboxBooking, SandboxBookingPanel } from "./sandbox-booking";
import { OperationalAppointment } from "./operational-appointment";
import { policyObject } from "@/lib/stylist-policy";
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

function QuoteSummary({ quote, sandbox, guidance }: { quote: Tables<"booking_quotes">; sandbox: boolean; guidance?: unknown }) {
  const instructions = guidanceLines(guidance);
  const deadlines = policyDeadlines(guidance, quote.starts_at, quote.timezone);
  const addOns = Array.isArray(quote.selected_add_ons)
    ? quote.selected_add_ons.flatMap(item => item && typeof item === "object" && !Array.isArray(item)
      && typeof item.name === "string" && typeof item.cents === "number" ? [{ name:item.name, cents:item.cents }] : [])
    : [];
  return <div className="booking-summary stack">
    <div>
      <p><strong>Quote {quote.version}</strong> · {bookingTime(quote.starts_at, quote.timezone)}</p>
      <p>{duration(quote.duration_minutes)} · {money(quote.total_cents ?? quote.labor_cents + quote.materials_cents)} quoted service price</p>
      <p className="small">{money(quote.labor_cents)} labor · {money(quote.materials_cents)} materials</p>
      {!!addOns.length && <ul aria-label="Selected add-ons">{addOns.map(item => <li key={item.name}>{item.name} · {money(item.cents)}</li>)}</ul>}
    </div>
    <div>
      <p><strong>Cancellation terms</strong></p>
      <p>{sandbox ? sandboxCancellation : quote.cancellation_terms}</p>
      {instructions.length > 0 && <ul>{instructions.map((line, index) => <li key={index}>{line}</li>)}</ul>}
      {!!deadlines.length && <dl>{deadlines.map(item=><div key={item.label}><dt>{item.label}</dt><dd>{item.time}</dd></div>)}</dl>}
      {quote.share_address && <p className="small">The professional shares the appointment address after confirmation.</p>}
    </div>
  </div>;
}

type Detail = Awaited<ReturnType<typeof bookingDetails>>;

async function Offer({ detail, search, sandbox, inDrawer }: { detail: Detail; search: { date?: string; duration?: string; addon?: string }; sandbox: boolean; inDrawer?: boolean }) {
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
  const addon = reschedule ? rowId.safeParse(search.addon).data : undefined;
  const [result, settings, allowed] = await Promise.all([
    addon ? client.rpc("favored_amended_slots", { wanted: request.id, local_day: day, addon })
      : reschedule ? client.rpc("favored_reschedule_options", { wanted: request.id, local_day: day })
      : client.rpc("booking_owner_slots", { wanted_request: request.id, local_day: day, minutes: quoteDuration }),
    client.from("booking_settings").select("hold_minutes, cancellation_terms").eq("business_id", owner.id).maybeSingle(),
    reschedule && request.service_id ? client.from("services").select("menu_details").eq("id", request.service_id).maybeSingle() : null,
  ]);
  if (result.error || settings.error) throw new Error("Couldn't load available times.");
  const applicable = policyObject(allowed?.data?.menu_details).addonIds;
  const optionIds = Array.isArray(applicable) ? applicable.filter((value): value is string => typeof value === "string") : [];
  const used = new Set(Array.isArray(accepted?.selected_add_ons) ? accepted.selected_add_ons.map(item => policyObject(item).id) : []);
  const configured = optionIds.length ? await client.from("service_add_ons").select("id,name,price_cents,duration_minutes")
    .eq("business_id", owner.id).in("id", optionIds).gt("price_cents", 0).order("name") : null;
  const options = (configured?.data ?? []).filter(option => !used.has(option.id));
  const replacements = policyObject(result.data).slots;
  const slots = reschedule && !addon
    ? (Array.isArray(replacements) ? replacements.flatMap(start => typeof start === "string" ? [{ starts_at: start }] : []) : [])
    : (Array.isArray(result.data) ? result.data.flatMap(slot => {
      const start = policyObject(slot).starts_at;
      return typeof start === "string" ? [{ starts_at: start }] : [];
    }) : []);

  return <section className="panel stack">
    <div>
      <h2>{reschedule ? "Propose a new time" : pending ? "Revise quote" : "Approve with a quote"}</h2>
      <p className="muted">{reschedule ? "The current appointment stays confirmed until the customer accepts an alternate time."
        : `The quote holds this time for up to ${settings.data?.hold_minutes ?? 15} minutes and expires before the appointment starts.`}</p>
    </div>
    <Form action={`/pro/${inDrawer ? "appointments" : "calendar"}/${request.id}`} replace={inDrawer} className="stack" key={`${day}-${quoteDuration}`}>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="offer-date">Offer date</label>
          <input id="offer-date" type="date" name="date" min={today} max={maxDate} defaultValue={day} required />
        </div>
        {options.length > 0 && <div className="field">
          <label htmlFor="offer-addon">Service add-on (optional)</label>
          <select id="offer-addon" name="addon" defaultValue={addon ?? ""}>
            <option value="">Keep current service and price</option>
            {options.map(option => <option key={option.id} value={option.id}>
              {option.name} · +{money(option.price_cents)}{option.duration_minutes ? ` · +${option.duration_minutes} min` : ""}
            </option>)}
          </select>
        </div>}
        {!reschedule && <div className="field">
          <label htmlFor="offer-duration">Quoted duration in minutes</label>
          <input id="offer-duration" type="number" name="duration" min={5} max={1440} defaultValue={quoteDuration} required />
        </div>}
      </div>
      <button className="button secondary">Show available times</button>
    </Form>
    <p className="muted small">Times in {owner.timezone.replaceAll("_", " ")} · {duration(quoteDuration)}.</p>
    {!reschedule && <p className="small">{sandbox ? sandboxCancellation : settings.data?.cancellation_terms ?? schedulingTerms}</p>}
    {slots.length > 0 ? <QuoteOfferForm request={request} quote={reschedule ? accepted : pending}
      reschedule={reschedule} mobile={owner.work_location_type === "mobile"} duration={quoteDuration} slots={slots} timezone={owner.timezone} operationId={randomUUID()} amendmentAddon={addon} />
      : <p role="status">No available times on this date for the selected duration.</p>}
  </section>;
}

export async function BookingDetail({ id, professional, search, verifyingPayment, inDrawer }: {
  id: string; professional: boolean; verifyingPayment?: boolean; inDrawer?: boolean; search?: { date?: string; duration?: string; addon?: string };
}) {
  const detail = await bookingDetails(id, professional);
  const client = await sessionClient();
  const [operational, completion, reschedules, guardian, invoiceResult] = await Promise.all([
    client.rpc("favored_v1_appointment", { wanted: id, command: "read" }),
    client.rpc("favored_v1_completion", { wanted: id, command: "read" }),
    client.rpc("favored_v1_reschedule_requests", { wanted: id }),
    client.rpc("favored_v1_guardian_intake", { wanted: id }),
    client.rpc("favored_individual_invoice", { wanted: id }),
  ]);
  const parsedInvoice = appointmentInvoice.safeParse(invoiceResult.data);
  const invoice = parsedInvoice.data;
  const invoiceUnavailable = !!invoiceResult.error || (invoiceResult.data != null && !invoice);
  const protection = policyObject(operational.data ?? undefined);
  const acceptedPolicy = policyObject(protection.terms);
  const cancellationPreview = policyObject(protection.cancellation_preview);
  const newTerms = !!acceptedPolicy.quote_id;
  const { request, confirmed, accepted, pending, quotes, events, address } = detail;
  const today = localDate(new Date(), request.timezone);
  const maxDate = addDays(today, 90);
  const selectedDate = bookingDate.safeParse(search?.date);
  const changeDate = selectedDate.success && selectedDate.data >= today && selectedDate.data <= maxDate
    ? selectedDate.data : accepted ? localDate(accepted.starts_at, request.timezone) : today;
  const changeOptions = !professional && newTerms && request.status === "confirmed" && accepted && Date.parse(accepted.starts_at)>Date.now()
    ? await client.rpc("favored_reschedule_options", { wanted: id, local_day: changeDate })
    : null;
  const [methods, addOns, receipts] = await Promise.all([
    pending ? client.rpc("favored_booking_balance_methods", { wanted: id, wanted_quote: pending.id }) : null,
    professional && invoice ? client.from("service_add_ons").select("id,name,price_cents")
      .eq("business_id", request.business_id).gt("price_cents", 0).order("name") : null,
    invoice ? client.rpc("favored_invoice_receipts", { wanted: id }) : null,
  ]);
  const now = Date.now();
  const status = bookingStatus(request, pending, now);
  const awaitingInstantPayment = request.instant_checkout && status === "awaiting_confirmation";
  const statusLabel = awaitingInstantPayment ? "Awaiting payment" : statusLabels[status];
  const currentOffer = pending && Date.parse(pending.expires_at) > now ? pending : undefined;
  const future = !confirmed || Date.parse(confirmed.starts_at) > now;
  const started = !!confirmed && Date.parse(confirmed.starts_at) <= now;
  const ended = !!confirmed && Date.parse(confirmed.ends_at) <= now;
  const active = status === "requested" || status === "awaiting_confirmation" || status === "confirmed";
  let sandbox: Awaited<ReturnType<typeof loadSandboxBooking>> | null = null;
  let sandboxError = false;
  try {
    sandbox = await loadSandboxBooking({ ...request, status }, currentOffer, accepted);
  } catch (error) {
    sandboxError = true;
    console.error("[sandbox-booking-load]", error instanceof Error ? error.message.slice(0, 180) : "unknown error");
  }
  const funds = professional && sandbox?.history.some(item => item.disposition === "accepted")
    ? await loadAppointmentFunds(id, request.business_id, status).catch(() => ["Temporarily unavailable"])
    : [];
  const rewardPreviewEnabled = !professional && !!sandbox?.payDeposit && process.env.FAVORED_REWARD_CHECKOUT_PREVIEW === "true" &&
    runtimeEnv().F1_DEPLOYMENT_ENV === "local" && !process.env.VERCEL_ENV &&
    !!sandboxConfig()?.direct?.businesses.includes(request.business_id);
  const reward = !professional && (status === "completed" || rewardPreviewEnabled)
    ? await (await sessionClient()).rpc("welcome_reward_summary")
    : null;
  const depositDue = !!sandbox && ((sandbox.payDeposit && !!currentOffer) || (sandbox.recovery && !!accepted));
  const amendment = policyObject(confirmed && currentOffer ? (await client.rpc("favored_reschedule_amendment", {
    wanted: id, booking_quote: currentOffer.id,
  })).data : undefined);
  const quoteLink = professional && currentOffer
    ? new URL(`/bookings/${id}`, runtimeEnv().NEXT_PUBLIC_APP_ORIGIN).href : undefined;
  const previous = quotes.filter((quote) => quote.id !== accepted?.id && quote.id !== currentOffer?.id);
  const StatusIcon = status === "confirmed" || status === "completed" ? CalendarCheck
    : status === "requested" || status === "awaiting_confirmation" ? CalendarClock : CalendarDays;
  return <>
    {!professional && <section className="flex flex-col items-center gap-5 py-6 text-center md:gap-7 md:py-12">
      <span className="grid size-16 place-items-center rounded-full bg-inverse text-on-inverse" aria-hidden="true"><StatusIcon size={28} /></span>
      <h1 id="appointment-service" className="type-page">{request.service_name}</h1>
      <p className="max-w-[520px] text-base leading-[26px] text-ink-2 md:text-[17px]">{request.business_name} · {statusLabel}</p>
      {depositDue && !verifyingPayment && <Button href="#payment">Review and pay deposit</Button>}
      {changeOptions?.data && <Button href={`?date=${changeDate}#reschedule`} type="secondary">Reschedule</Button>}
    </section>}
    {!inDrawer && <Link className="back-link" href={professional ? "/pro/calendar" : "/account"}>
      {professional ? "← Back to calendar" : "← Back to your appointments"}
    </Link>}
    {professional && <Link className="back-link" href={`/pro/calendar/${id}/evidence`}>Review appointment evidence</Link>}
    <div className={styles.overview}>
      <section className="panel stack" aria-labelledby="appointment-service">
        {professional && <><p className="muted small">{request.business_name}</p>
          <h1 id="appointment-service">{request.service_name}</h1></>}
        {professional && <p><Link href={`/pro/clients?client=${request.customer_id}`}>{clientReference(request.customer_id)}</Link></p>}
        <p>Appointment status · <strong className="status">{statusLabel}</strong></p>
        <h2>{confirmed ? "Appointment time" : currentOffer ? awaitingInstantPayment ? "Reserved time" : "Offered time" : "Requested time"}</h2>
        <p><time dateTime={confirmed?.starts_at ?? currentOffer?.starts_at ?? request.requested_start}>
          {bookingTime(confirmed?.starts_at ?? currentOffer?.starts_at ?? request.requested_start, accepted?.timezone ?? currentOffer?.timezone ?? request.timezone)}
        </time> · {duration(accepted?.duration_minutes ?? currentOffer?.duration_minutes ?? request.duration_minutes)}</p>
        {guardian.data && <div><strong>Guardian-managed appointment</strong>
          <p>{guardian.data.name} · {guardian.data.age_band === "under-6" ? "Under 6" : guardian.data.age_band.replace("-", "–")}</p>
          {professional && <p className="small">Confirm the age, guardian attendance and preparation requirements before offering a quote. Use the adult account for all communications.</p>}
        </div>}
        {request.intake && <div><strong>Customer notes</strong><p className="profile-bio">{request.intake}</p></div>}
        {address && <div><strong>Appointment address</strong><p className="profile-bio">{address}</p></div>}
        {status === "requested" && <p className="muted">The professional will review this request. The time is available to other customers until a quote holds it.</p>}
        {status === "expired" && <p className="muted">The time to respond has passed. A new request can start from the professional’s booking page.</p>}
        {confirmed && accepted && <QuoteSummary quote={accepted} sandbox={!!sandbox} guidance={detail.guidance.find(row => row.quote_id === accepted.id)?.policy} />}
        {currentOffer && <section className={styles.offer}>
          <h2>{confirmed ? "Alternate time offered" : awaitingInstantPayment ? "Reserved for payment" : "Quote awaiting acceptance"}</h2>
          <p className="muted">Held until {bookingTime(currentOffer.expires_at, currentOffer.timezone)}.</p>
          <QuoteSummary quote={currentOffer} sandbox={!!sandbox} guidance={detail.guidance.find(row => row.quote_id === currentOffer.id)?.policy} />
          {typeof amendment.amount === "number" && <div className="fv-stack">
            <p>{String(amendment.name)} · Price difference +{money(amendment.amount)}</p>
            <p>Current service price {money(Number(amendment.original))} · Revised price {money(Number(amendment.original) + amendment.amount)}</p>
            <p>Existing deposits and booking fees carry forward. Accepting the change updates the invoice.</p>
          </div>}
          {quoteLink && <div className="stack">
            <p>{depositDue
              ? "Send this link to your customer so they can sign in, review the quote, and pay the deposit."
              : "Send this link to your customer so they can sign in and review the quote."}</p>
            <div className="actions"><ShareLink path={quoteLink} label={depositDue ? "Copy deposit payment link" : "Copy customer quote link"} /></div>
          </div>}
          {!professional && <>
            {(confirmed || (!sandboxError && !sandbox?.enrolled && !sandbox?.frozen)) && <AcceptQuoteForm request={id} quote={currentOffer.id} reschedule={!!confirmed} amended={typeof amendment.amount === "number"} />}
            {confirmed && <BookingCommand id={id} command="reject_alternate" version={currentOffer.id} label="Keep original time" />}
          </>}
        </section>}
      </section>
      {sandboxError && <section className="panel stack"><h2>Payment status unavailable</h2><p role="status">Refresh the booking to try again.</p></section>}
      {invoiceUnavailable && <section className="panel stack"><h2>Invoice temporarily unavailable</h2><p>Refresh the page to try again.</p></section>}
      {invoice && <IndividualAppointmentInvoice booking={id} invoice={invoice} professional={professional}
        timezone={request.timezone} addOns={addOns?.data ?? []} verifying={verifyingPayment && invoice.checkout_open}
        funds={funds} receipts={policyObject(receipts?.data ?? undefined)} />}
      {sandbox && !invoice && <SandboxBookingPanel request={request} offer={currentOffer} accepted={accepted} state={sandbox} funds={funds} professional={professional} verifyingPayment={verifyingPayment}
        suppressBalance={invoiceUnavailable} balanceMethods={methods?.data ?? defaultBalanceMethods}
        rewardPreview={rewardPreviewEnabled && !!reward?.data && typeof reward.data === "object" && !Array.isArray(reward.data) && reward.data.state === "earned"} />}
      {!sandbox && !sandboxError && <section className="panel stack"><h2>Payment</h2><p>Payment status · Scheduling only</p></section>}
    </div>
    {reward && status === "completed" && <WelcomeReward data={reward.data} unavailable={!!reward.error} />}
    {professional && detail.owner && detail.owner.status !== "suspended" && ((status === "confirmed" && started) || status === "in_progress") &&
      <section className="panel stack"><h2>Next action</h2>
        {status === "confirmed" && <BookingCommand id={id} command="start" label="Mark in progress" />}
        {status === "confirmed" && ended && !newTerms &&
          <details><summary>Mark no-show</summary><BookingCommand id={id} command="no_show" label="Confirm no-show" reason /></details>}
        {status === "in_progress" && <BookingCommand id={id} command="complete" label="Mark completed" />}
      </section>}
    {professional && !awaitingInstantPayment && active && future && <Offer detail={detail} search={search ?? {}} sandbox={!!sandbox} inDrawer={inDrawer} />}
    {(active || (pending && !currentOffer) || (status === "expired" && request.status !== "expired")) &&
      <section className="panel stack">
        <h2>Manage appointment</h2>
        {future && active && <details>
          <summary>{confirmed ? "Cancel appointment" : "Cancel request"}</summary>
          {typeof cancellationPreview.timely === "boolean" && typeof acceptedPolicy.deadline === "string" && <>
            <p>{bookingTime(acceptedPolicy.deadline, request.timezone)} is your accepted cancellation deadline. {cancellationPreview.timely ? "Cancelling now is timely." : "Cancelling now is late."}</p>
            <p>Expected deposit refund {money(Number(cancellationPreview.principal_refund))} · Booking fee refund {money(Number(cancellationPreview.fee_refund))} · Deposit retained {money(Number(cancellationPreview.forfeited))}.</p>
          </>}
          <BookingCommand id={id} command="cancel" label="Confirm cancellation" reason />
        </details>}
        {professional && !awaitingInstantPayment && (status === "requested" || status === "awaiting_confirmation") && <details>
          <summary>Decline request</summary><BookingCommand id={id} command="decline" label="Confirm decline" reason />
        </details>}
        {(currentOffer || (pending && !currentOffer) || (status === "expired" && request.status !== "expired")) &&
          <BookingCommand id={id} command="refresh" label="Refresh booking status" />}
      </section>}
    {previous.length > 0 && <details className="panel stack">
      <summary>Earlier quotes</summary>
      {previous.map((quote) => <QuoteSummary key={quote.id} quote={quote} sandbox={!!sandbox} guidance={detail.guidance.find(row => row.quote_id === quote.id)?.policy} />)}
    </details>}
    <section className={`panel stack ${styles.activity}`}>
      <h2>Booking activity</h2>
      <ol className="timeline">
        {events.map((event) => <li key={event.id}>
          <p><strong>{eventLabels[event.kind as keyof typeof eventLabels] ?? statusLabels[event.new_status]}</strong></p>
          <time dateTime={event.created_at}>{bookingTime(event.created_at, request.timezone)}</time>
          {event.reason && <p>{event.reason}</p>}
        </li>)}
      </ol>
    </section>
    {professional && status === "cancelled_customer" && <ReleasedDeposit booking={id} />}
    {operational.data && <OperationalAppointment id={id} data={operational.data} completion={completion.data ?? undefined} unifiedInvoice={!!invoice || invoiceUnavailable} reschedules={reschedules.data ?? undefined} timezone={request.timezone}
      rescheduleOptions={changeOptions ? { data: changeOptions.data, unavailable: !!changeOptions.error,
        day: changeDate, open: selectedDate.success, today, maxDate, price: accepted?.total_cents ?? 0,
        deposit: invoice?.deposit_paid ?? 0, fee: invoice?.booking_fee ?? 0 } : undefined} />}
    <BookingTrustPanel booking={id} canReportLateFee={!!confirmed} />
  </>;
}
