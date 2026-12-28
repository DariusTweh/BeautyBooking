import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { LinkClientForm } from "@/components/manual-forms";
import { bookingTime } from "@/lib/booking-format";
import { guidanceLines } from "@/lib/booking-guidance";
import { bookingDetails } from "@/lib/bookings";
import { money } from "@/lib/format";
import { requireIdentity } from "@/lib/session";
import { readTrust } from "@/lib/trust";

export const metadata: Metadata = { title: "Appointment evidence", robots: { index: false } };

const evidenceSchema = z.object({
  notifications: z.array(z.object({
    kind: z.string(), state: z.string(), quote: z.string().nullable(), sent_at: z.string().nullable(),
    delivery: z.array(z.object({ kind: z.string(), at: z.string() })),
  })),
  payments: z.array(z.object({
    reference: z.string(), phase: z.string(), gross: z.number().int(), fee_cents: z.number().int(),
    refund_cents: z.number().int(), status: z.string(), at: z.string(),
  })),
});
const humanize = (value: string) => value.replaceAll("_", " ");

export default async function AppointmentEvidence({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { request, accepted, quotes, events, guidance } = await bookingDetails(id, true);
  const { client } = await requireIdentity();
  const [trust, result, directory, policyEvidence] = await Promise.all([
    readTrust("booking", id), client.rpc("read_booking_evidence", { wanted: id }),
    client.from("stylist_clients").select("id,name,booking_customer_id").eq("business_id", request.business_id)
      .or(`booking_customer_id.is.null,booking_customer_id.eq.${request.customer_id}`).order("name").limit(200),
    client.rpc("booking_policy_evidence",{wanted:id}),
  ]);
  const linked = directory.data?.find(record => record.booking_customer_id === request.customer_id);
  if (result.error) throw new Error("Couldn't load appointment evidence.");
  if (!result.data) notFound();
  const evidence = evidenceSchema.parse(result.data);
  const displayTime = (value: string) => bookingTime(value, accepted?.timezone ?? request.timezone);
  const agreedTerms = quotes.filter(quote => events.some(event => event.quote_id === quote.id &&
    (event.kind === "accepted" || event.kind === "rescheduled")));
  return <>
    <header className="fv-page-heading"><div><h1>Appointment evidence</h1><p>{request.service_name}</p></div>
      <Link href={`/pro/calendar/${id}`}>Back to appointment</Link>
    </header>
    <section className="fv-card fv-stack">
      <h2>Client record</h2>
      {linked ? <Link href={`/pro/clients/${linked.id}`}>{linked.name}</Link> : directory.data?.length
        ? <LinkClientForm booking={id} clients={directory.data} /> : <Link href="/pro/clients">Open client directory</Link>}
    </section>
    <section className="fv-card fv-stack">
      <h2>Accepted agreements</h2>
      {agreedTerms.length ? agreedTerms.map(quote => {
        const acceptance = events.find(event => event.quote_id === quote.id && (event.kind === "accepted" || event.kind === "rescheduled"));
        const notes = guidanceLines(guidance.find(entry => entry.quote_id === quote.id)?.policy);
        return <article key={quote.id} className="fv-stack">
          <h3>Quote {quote.version}</h3>
          <p>{bookingTime(quote.starts_at, quote.timezone)} · {money(quote.total_cents ?? quote.labor_cents + quote.materials_cents)}</p>
          {acceptance && <p>Accepted {displayTime(acceptance.created_at)}</p>}
          <p>{quote.cancellation_terms}</p>
          {!!notes.length && <ul>{notes.map((note, index) => <li key={index}>{note}</li>)}</ul>}
        </article>;
      }) : <p>No quote acceptance is recorded.</p>}
    </section>
    <section className="fv-card fv-stack">
      <h2>Appointment timeline</h2>
      {Array.isArray(policyEvidence.data) && policyEvidence.data.map((entry,index)=>{
        if (!entry || typeof entry!=="object" || Array.isArray(entry) || typeof entry.acceptedAt!=="string") return null;
        const policy=entry.policy && typeof entry.policy==="object" && !Array.isArray(entry.policy) ? entry.policy : null;
        return <p key={index}>Policy accepted {displayTime(entry.acceptedAt)}{policy?.business_policy_version ? ` · Business version ${policy.business_policy_version}` : ""}{policy?.service_policy_version ? ` · Service version ${policy.service_policy_version}` : ""}</p>;
      })}
      <ul className="fv-records">{events.map(event => <li key={event.id}>
        <span>{event.kind === "no_show" ? "Stylist reported a no-show" : humanize(event.kind)}</span><span>{displayTime(event.created_at)}</span>
      </li>)}</ul>
    </section>
    <section className="fv-card fv-stack">
      <h2>Customer notifications</h2>
      {!evidence.notifications.length && <p>No notifications were recorded.</p>}
      <ul className="fv-records">{evidence.notifications.map((row, index) => <li key={index}>
        <div><strong>{humanize(row.kind)}</strong>
          <p>{row.state === "sent" ? "Submitted to provider" : humanize(row.state)}{row.sent_at && ` · ${displayTime(row.sent_at)}`}</p>
          {!!row.delivery.length && <p>{row.delivery.map(event => `${event.kind} · ${displayTime(event.at)}`).join(" · ")}</p>}
        </div>
      </li>)}</ul>
    </section>
    <section className="fv-card fv-stack">
      <h2>Booking messages</h2>
      {!trust.messages.length && <p>No booking messages are recorded.</p>}
      <ul className="fv-records">{trust.messages.map(message => <li key={message.id}>
        <div><strong>{humanize(message.author_role)}</strong> · {displayTime(message.created_at)}<p>{message.body}</p></div>
      </li>)}</ul>
    </section>
    <section className="fv-card fv-stack">
      <h2>Recorded sandbox payments</h2>
      {!evidence.payments.length && <p>No sandbox charges are recorded.</p>}
      <ul className="fv-records">{evidence.payments.map(payment => <li key={payment.reference}>
        <div><strong>{humanize(payment.phase)} · {money(payment.gross)}</strong><p>{humanize(payment.status)} · {displayTime(payment.at)}</p>
          {payment.fee_cents > 0 && <p>Booking fee included · {money(payment.fee_cents)}</p>}
          {payment.refund_cents > 0 && <p>Refunds recorded · {money(payment.refund_cents)}</p>}
          <p className="fv-small fv-muted">{payment.reference}</p></div>
      </li>)}</ul>
    </section>
  </>;
}
