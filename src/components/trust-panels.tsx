import { authorizeCancellationRefund, writeDispute } from "@/app/operational-actions";
import { disputeTopics } from "@/lib/operational-disputes";
import { sessionClient } from "@/lib/supabase";
import { policyObject } from "@/lib/stylist-policy";
import { OperationalForm } from "./operational-forms";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { money } from "@/lib/format";
import { caseLabels, checkKinds, checkLabels, readTrust, trustLabel, trustTime, type CaseDetail, type TimelineItem, type TrustProfile } from "@/lib/trust";
import { TextAreaField } from "./favored/forms-core";
import { TrustForm } from "./trust-form";

export function TrustText({ label, max = 2000 }: { label: string; max?: number }) {
  return <label className="field">{label}<textarea name="body" maxLength={max} rows={3} required /></label>;
}

export function TrustTimeline({ items }: { items: TimelineItem[] }) {
  if (!items.length) return null;
  return <details className="panel stack">
    <summary>Booking and payment evidence</summary>
    <ol className="unlisted stack">{items.map((item,index) => <li key={`${item.at}-${item.kind}-${index}`}>
      <time dateTime={item.at}>{trustTime(item.at)}</time> · {trustLabel(item.kind)} · {trustLabel(item.status)}
      {item.cents !== null && ` · ${money(item.cents)} sandbox`}
    </li>)}</ol>
  </details>;
}

export async function BookingTrustPanel({ booking, canReportLateFee }: { booking: string; canReportLateFee: boolean }) {
  const data = await readTrust("booking",booking);
  return <>
    <section className="panel stack">
      <h2>Booking messages</h2>
      <p className="muted">Only the customer and stylist can read this conversation. Changes to the appointment require a new quote.</p>
      {data.messages.length ? <ol className="unlisted stack">{data.messages.map(message => <li key={message.id}>
        <p className="small"><strong>{message.author_role === "stylist" ? "Stylist" : "Customer"}</strong> · <time dateTime={message.created_at}>{trustTime(message.created_at)}</time></p>
        <p className="message-text">{message.body}</p>
        {message.attachment && <a href={`/api/booking-attachments/${message.attachment}`}>Download attached image</a>}
      </li>)}</ol> : <p className="muted">No messages yet.</p>}
      <TrustForm command="message" target={booking} operation={randomUUID()} submit="Send message">
        <TrustText label="Message" />
        <label className="field">Attach an image (optional, PNG or JPEG, up to 200 KB)
          <input type="file" name="attachment" accept="image/png,image/jpeg" />
        </label>
      </TrustForm>
    </section>
    <section className="panel stack">
      <h2>Booking support</h2>
      {data.cases.map(c => <Link key={c.id} href={`/support/${c.id}`}>{caseLabels[c.kind]} · {trustLabel(c.status)}</Link>)}
      <details><summary>Report an issue</summary>
        <TrustForm command="report" target={booking} operation={randomUUID()} submit="Submit to support">
          <label className="field">Issue type <select name="kind" defaultValue="service">
            <option value="service">Service report</option><option value="safety">Safety report</option>
            <option value="dispute">Booking dispute</option><option value="refund">Refund request</option>
            {data.role === "stylist" && <option value="attribution">Attribution appeal</option>}
          </select></label>
          <TrustText label="What happened?" />
        </TrustForm>
      </details>
      <details><summary>Submit a structured dispute</summary>
        <OperationalForm action={writeDispute.bind(null, booking, "submit", randomUUID())} label="Submit dispute">
          <label className="fv-field">Category<select name="category">{Object.entries(disputeTopics).map(([key, label]) =>
            <option key={key} value={key}>{label}</option>)}</select></label>
          <label className="fv-field">Describe the dispute<textarea name="note" required rows={3} maxLength={2000} /></label>
        </OperationalForm>
      </details>
      {data.role === "customer" && canReportLateFee && <details><summary>Dispute a late fee</summary>
        <TrustForm command="late_fee" target={booking} operation={randomUUID()} submit="Request late fee review">
          <TextAreaField label="Tell us about the late fee" name="body" rows={3} required maxLength={2000} />
        </TrustForm>
      </details>}
    </section>
    <TrustTimeline items={data.timeline} />
    {data.canReview && <section className="panel stack">
      <h2>Review this completed appointment</h2>
      <p className="muted">Your rating and review appear on the public profile when it is published. Keep personal information out of your review.</p>
      <TrustForm command="review" target={booking} operation={randomUUID()} submit="Publish booking review">
        <label className="field">Rating <select name="rating" defaultValue="5">
          {[5,4,3,2,1].map(n => <option key={n} value={n}>{n} out of 5</option>)}
        </select></label>
        <TrustText label="Your review" max={1000} />
      </TrustForm>
    </section>}
  </>;
}

export function PublicTrustPanel({ profile }: { profile: TrustProfile | null }) {
  return <>
    <section className="panel stack">
      <h2>Professional checks</h2>
      <dl>{checkKinds.map(kind => {
        const check = profile?.statuses[kind];
        return <div className="terms-row" key={kind}>
          <dt>{checkLabels[kind]}</dt><dd>{trustLabel(check?.status ?? "not recorded")}{check?.scope && ` · ${check.scope}`}</dd>
        </div>;
      })}</dl>
    </section>
    <section className="panel stack">
      <h2>Completed-booking reviews</h2>
      {profile?.reviews.length ? <ul className="unlisted stack">{profile.reviews.map((review,index) => <li key={`${review.created_at}-${index}`}>
        <p><strong>{review.rating} out of 5</strong> · Verified completed booking</p>
        <p className="message-text">{review.body}</p>
      </li>)}</ul> : <p className="muted">No completed-booking reviews yet.</p>}
    </section>
  </>;
}

export async function CasePanel({ detail, staff }: { detail: CaseDetail; staff?: boolean }) {
  const client = await sessionClient();
  const [{ data }, { data: refunds }] = await Promise.all([
    client.rpc("favored_v1_dispute", { command: "read", wanted: detail.id }),
    client.rpc("favored_v1_refund", { wanted: detail.id }),
  ]);
  const obligations = Array.isArray(refunds) ? refunds.map(policyObject) : [];
  const refundLabels: Record<string, string> = {
    ready: "Awaiting finance approval", reconciled: "Provider confirmed", pending: "Provider refund pending",
    disputed: "Dispute under review", reconcile_prior: "Earlier refund needs reconciliation", review_fee: "Application fee needs review",
    authorized: "Authorized and queued", merchant_shortfall: "Awaiting merchant funds", finance_review: "Finance review needed",
    submitted: "Submitted to Stripe", review: "Finance review needed",
  };
  const structured = policyObject(data ?? undefined);
  const appeal = policyObject(structured.appeal);
  const category = typeof structured.topic === "string" ? disputeTopics[structured.topic as keyof typeof disputeTopics] : undefined;
  const isOpen = detail.status !== "resolved" && detail.status !== "refunded";
  return <>
    <section className="panel stack">
      <h1>{caseLabels[detail.kind]}</h1>
      {category && <p>{category}</p>}
      {typeof structured.professional_response_by === "string" && <p>Initial response target · {trustTime(structured.professional_response_by)}</p>}
      {!!appeal.reason && <p>Appeal · {String(appeal.reason)}</p>}
      {!!appeal.decision && <p>Appeal decision · {String(appeal.decision)}</p>}
      {!staff && !isOpen && !appeal.id && <details><summary>Request review of the decision</summary>
        <OperationalForm action={writeDispute.bind(null, detail.id, "appeal", randomUUID())} label="Submit appeal">
          <label className="fv-field">Reason<textarea name="note" required rows={3} maxLength={2000} /></label>
        </OperationalForm>
      </details>}
      {staff && !!appeal.id && !appeal.decision && <details><summary>Review appeal</summary>
        <OperationalForm action={writeDispute.bind(null, detail.id, "decide-appeal", randomUUID())} label="Record appeal decision">
          <label className="fv-field">Decision and reason<textarea name="note" required rows={3} maxLength={2000} /></label>
        </OperationalForm>
      </details>}
      <p>{detail.businessName} · <strong>{trustLabel(detail.status)}</strong></p>
      {detail.outcome && <p>{trustLabel(detail.outcome)}</p>}
      <ol className="unlisted stack">{detail.events.map(event => <li key={event.id}>
        <p className="small">{trustLabel(event.actor_role)} · {trustLabel(event.kind)} · <time dateTime={event.created_at}>{trustTime(event.created_at)}</time></p>
        <p className="message-text">{event.body}</p>
      </li>)}</ol>
      {!staff && isOpen && <TrustForm command="case_evidence" target={detail.id} operation={randomUUID()} submit="Add information">
        <TrustText label="Case information" />
      </TrustForm>}
    </section>
    {obligations.length > 0 && <section className="panel stack">
      <h2>Cancellation refund</h2>
      {obligations.map((item,index) => <div key={typeof item.charge === "string" ? item.charge : index} className="fv-stack">
        <p>{refundLabels[String(item.state)] ?? "Finance review needed"}</p>
        {item.state !== "reconciled" && <p>Remaining service principal {money(Number(item.principal_due))} · Favored fee {money(Number(item.fee_due))}</p>}
        {staff && detail.canDecide && typeof item.charge === "string" && item.state === "ready" && <OperationalForm
          action={authorizeCancellationRefund.bind(null, detail.id, String(item.charge), randomUUID())}
          label="Authorize cancellation refund">
          <label className="fv-field">Refund approval reason<textarea name="reason" required rows={2} maxLength={2000} /></label>
        </OperationalForm>}
      </div>)}
    </section>}
    <TrustTimeline items={detail.timeline} />
    {staff && isOpen && detail.canDecide && <section className="panel stack">
      <h2>Human decision</h2>
      <TrustForm command="case_decide" target={detail.id} operation={randomUUID()} submit="Record decision">
        <label className="field">Decision <select name="outcome" defaultValue={detail.status === "open" ? "review" : "resolve"}>
          {detail.status === "open" && <option value="review">Begin review</option>}
          <option value="resolve">Resolve without a new refund</option>
          {detail.kind === "attribution" && <option value="exclude_attribution">Exclude uncollected attribution</option>}
        </select></label>
        <TrustText label="Decision reason shared with the case participants" />
      </TrustForm>
      {detail.refundable.length > 0 && obligations.length === 0 && <details><summary>Approve a sandbox refund</summary>
        <TrustForm command="case_decide" target={detail.id} operation={randomUUID()} submit="Authorize refund">
          <input type="hidden" name="outcome" value="refund" />
          <label className="field">Charge <select name="charge" required>
            {detail.refundable.map(charge => <option key={charge.id} value={charge.id}>{trustLabel(charge.phase)} · {money(charge.remaining)} refundable</option>)}
          </select></label>
          <label className="field">Refund amount in USD cents <input name="cents" type="number" min="1" max={Math.max(...detail.refundable.map(c=>c.remaining))} required /></label>
          <TrustText label="Refund reason shared with the case participants" />
        </TrustForm>
      </details>}
    </section>}
  </>;
}

export async function TrustNotifications() {
  const items = await readTrust("notices");
  return <section className="panel stack">
    <h2>Booking notifications</h2>
    {items.length ? <ul className="unlisted stack">{items.map(notice => <li key={notice.event_id}>
      <Link href={notice.topic === "case" ? `/support/${notice.subject}` : `${notice.booking_role === "stylist" ? "/pro/calendar" : "/bookings"}/${notice.subject}`}>
        {notice.topic === "case" ? "Support case update" : "Booking message"}
      </Link>
      {!notice.read_at && <TrustForm command="notice_read" target={notice.event_id} operation={randomUUID()} submit="Mark as read" />}
    </li>)}</ul> : <p className="muted">No booking notifications yet.</p>}
  </section>;
}
