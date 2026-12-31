import { randomUUID } from "node:crypto";
import { declineReschedule, requestReschedule, updateRecoveryPreference, writeOperationalAppointment } from "@/app/operational-actions";
import { bookingTime } from "@/lib/booking-format";
import { money } from "@/lib/format";
import { policyObject } from "@/lib/stylist-policy";
import type { Json } from "@/lib/database.types";
import { LegalConsent } from "./legal-consent";
import { OperationalForm } from "./operational-forms";

export function OperationalAppointment({ id, data, completion, reschedules, timezone, unifiedInvoice }: {
  id: string; data: Json; completion?: Json; reschedules?: Json; timezone: string; unifiedInvoice?: boolean;
}) {
  const record = policyObject(data);
  const terms = policyObject(record.terms);
  const incident = policyObject(record.incident);
  const late = policyObject(record.late_fee);
  const delay = policyObject(record.delay);
  const changes = Array.isArray(reschedules) ? reschedules.map(policyObject) : [];
  const cancellation = policyObject(record.cancellation);
  const reliability = policyObject(record.reliability);
  const settlement = policyObject(completion);
  const format = (value: Json | undefined) => typeof value === "string" ? bookingTime(value, timezone) : "";
  const provider = record.stylist === true;
  const customer = record.customer === true;
  const reviewer = record.reviewer === true && !provider && !customer;
  const confirmed = record.status === "confirmed";
  const completed = record.status === "completed";
  const action = (command: string) => writeOperationalAppointment.bind(null, id, command);
  const reason = (label = "Reason") => <label className="fv-field">{label}<textarea name="note" rows={2} maxLength={500} required /></label>;
  const depositRefund = typeof record.refund_due === "number" ? record.refund_due : 0;
  const settledRefund = typeof record.reconciled_refund === "number" ? record.reconciled_refund : 0;

  return <>
    {terms.quote_id && <section className="panel fv-stack" aria-label="Appointment protections">
      <h2>Appointment protections</h2>
      <p>Cancellation deadline · {format(terms.deadline)}</p>
      <p>Arrival grace period · {String(terms.arrival_minutes)} minutes. {Number(terms.late_fee_cents) > 0 &&
        `An eligible late arrival may incur ${money(Number(terms.late_fee_cents))} if service proceeds.`}</p>
      {cancellation.reason && <p>Cancellation recorded {format(cancellation.submitted_at)}. Refund obligation {money(depositRefund)} · Confirmed refund {money(settledRefund)}.</p>}
      {!!incident.state && <p>No-show review · {String(incident.state)}. Initial challenge window ends {format(incident.challenge_until)}.</p>}
      {!!incident.report && <p>{String(incident.report)}</p>}
      {!!incident.challenge && <p>{String(incident.challenge)}</p>}
      {!!incident.decision && <p>{String(incident.decision)}</p>}
      {!!incident.appealed_at && <p>No-show appeal · {incident.appeal_outcome ? String(incident.appeal_outcome) : "Under review"}</p>}
      {!!incident.appeal_decision && <p>{String(incident.appeal_decision)}</p>}
      {customer && confirmed && Date.now() < Date.parse(String(terms.starts_at)) && <details>
        <summary>Request a different time</summary>
        <OperationalForm action={requestReschedule.bind(null, id, randomUUID())} label="Request reschedule">
          <label className="fv-field">New start with a time zone<input name="starts" required placeholder="2027-01-15T14:00:00-06:00" /></label>
          <LegalConsent scope="individual" />
          <label className="fv-check"><input type="checkbox" name="confirm" required />I authorize the new time at the same price if it qualifies for a free reschedule.</label>
        </OperationalForm>
      </details>}
      {changes.map(change => <div className="fv-record" key={String(change.id)}>
        <p>Requested {format(change.requested_start)} · {String(change.state).replaceAll("_", " ")}</p>
        {provider && change.state === "pending" && <OperationalForm action={declineReschedule.bind(null, id, String(change.id))} label="Decline request" />}
      </div>)}
      {customer && <details><summary>Available-time alerts for this stylist</summary>
        <OperationalForm action={updateRecoveryPreference.bind(null, id, true)} label="Enable alerts for this service" />
        <OperationalForm action={updateRecoveryPreference.bind(null, id, false)} label="Disable alerts for this service" />
      </details>}
      {!!record.arrival && <p>Check-in recorded {format(record.arrival)}.</p>}
      {record.arrival_needs_confirmation === true && <p>Professional recorded this arrival. Customer confirmation is pending.</p>}
      {!!delay.estimated_start && <p>Professional delay · Estimated start {format(delay.estimated_start)}. {String(delay.reason)}</p>}
      {!!late.state && <p>Late fee assessment · {money(Number(late.amount_cents))} · {String(late.state)}. No automatic collection.</p>}
      {customer && !record.arrival && (confirmed || record.status === "in_progress") &&
        <OperationalForm action={action("check-in")} label="I’m here" />}
      {provider && !record.arrival && (confirmed || record.status === "in_progress") &&
        <OperationalForm action={action("record-arrival")} label="Record arrival now" />}
      {customer && record.arrival_needs_confirmation === true && <>
        <OperationalForm action={action("confirm-arrival")} label="Confirm recorded arrival" />
        <p>If the recorded time is incorrect, use the appointment’s support options to request a review.</p>
      </>}
      {provider && confirmed && Date.now() >= Date.parse(String(terms.starts_at)) + Number(terms.arrival_minutes) * 60000 && !incident.state &&
        <details><summary>Report a no-show</summary><OperationalForm action={action("report-no-show")} label="Submit report">{reason("What happened")}</OperationalForm></details>}
      {customer && incident.state === "reported" &&
        <details><summary>Challenge no-show report</summary><OperationalForm action={action("challenge-no-show")} label="Submit challenge">{reason()}</OperationalForm></details>}
      {customer && incident.state === "confirmed" && !incident.appealed_at &&
        <details><summary>Appeal confirmed no-show</summary><OperationalForm action={action("appeal-no-show")} label="Submit no-show appeal">{reason()}</OperationalForm></details>}
      {reviewer && !!incident.appealed_at && !incident.appeal_outcome &&
        <details><summary>Review no-show appeal</summary>
          <p>{String(incident.appeal_note)}</p>
          <OperationalForm action={action("reverse-no-show-appeal")} label="Reverse confirmed no-show">{reason("Decision reason")}</OperationalForm>
          <OperationalForm action={action("uphold-no-show-appeal")} label="Uphold confirmed no-show">{reason("Decision reason")}</OperationalForm>
        </details>}
      {reviewer && ["reported", "disputed"].includes(String(incident.state)) &&
        <details><summary>Review no-show</summary>
          {!record.arrival && <OperationalForm action={action("confirm-no-show")} label="Confirm after challenge window">{reason("Decision reason")}</OperationalForm>}
          <OperationalForm action={action("dismiss-no-show")} label="Dismiss report">{reason("Decision reason")}</OperationalForm>
        </details>}
      {provider && (confirmed || record.status === "in_progress") &&
        <details><summary>Report a delay</summary><OperationalForm action={action("delay")} label="Save estimated start">
          <label className="fv-field">Estimated start in ISO 8601 with a time zone<input name="estimate" required /></label>
          {reason()}
        </OperationalForm></details>}
      {provider && completed && !late.state && !delay.estimated_start && !!record.arrival && record.arrival_needs_confirmation !== true &&
        Date.parse(String(record.arrival))>Date.parse(String(terms.starts_at))+Number(terms.arrival_minutes)*60000 &&
        Number(terms.late_fee_cents) > 0 && <OperationalForm action={action("assess-late")} label="Assess disclosed late fee" />}
      {provider && !!late.state && late.state !== "waived" && <OperationalForm action={action("waive-late")} label="Waive late fee" />}
      {customer && late.state === "assessment" && <details><summary>Challenge late fee</summary>
        <OperationalForm action={action("challenge-late")} label="Submit challenge">{reason()}</OperationalForm>
      </details>}
    </section>}
    {settlement.booking_id && <section className="panel fv-stack" aria-label="Completion review">
      <h2>Completion review</h2>
      <p>Lifecycle · {({
        appointment_confirmed: "Appointment confirmed",
        service_performed: "Service performed",
        financially_settled: "Financially settled",
        customer_confirmation_pending: "Customer confirmation pending",
        completion_finalized: "Completion finalized",
        completion_disputed: "Completion disputed",
        loyalty_qualified: "Loyalty qualified",
      } as Record<string, string>)[String(settlement.state)] ?? (settlement.finalized_at ? "Completion finalized" : "Appointment confirmed")}</p>
      <p>Balance · {({
        provider_verified: "Verified by Stripe", cash: "Reported paid in cash", external: "Reported paid outside Favored",
        outstanding: "Outstanding", disputed: "Disputed",
      } as Record<string, string>)[String(settlement.paid_state)] ?? "Pending"}</p>
      {settlement.service_performed_at && <p>Service performed {format(settlement.service_performed_at)}. The final invoice and payment history are available above.</p>}
      <p>{settlement.disputed_at ? "Completion is under review." : settlement.finalized_at ? "Completion finalized." : "Service recorded. Completion is pending settlement and review."}</p>
      {provider && !unifiedInvoice && !settlement.finalized_at && settlement.paid_state !== "provider_verified" &&
        <OperationalForm action={action("external-balance")} label="Record balance status">
          <label className="fv-field">Balance method<select name="method" defaultValue={String(settlement.balance_method)}>
            <option value="outstanding">Outstanding</option><option value="cash">Paid in cash</option><option value="external">Paid externally</option>
          </select></label>
        </OperationalForm>}
      {customer && !settlement.disputed_at && <>
        {!settlement.finalized_at && !["outstanding", "disputed"].includes(String(settlement.paid_state)) && <OperationalForm action={action("confirm")} label="Confirm completion and balance" />}
        <OperationalForm action={action("dispute")} label="Dispute completion" />
      </>}
    </section>}
    {provider && <details className="panel fv-stack"><summary>Customer booking access</summary>
      <p>{record.blocked ? "This account cannot make new appointments with your studio." : "You can restrict future bookings with your studio."} Existing appointments and support remain available.</p>
      {terms.quote_id && <p>Completed appointments {String(reliability.completed ?? 0)} · Confirmed no-shows in the past 90 days {String(reliability.no_shows ?? 0)}.</p>}
      <OperationalForm action={action(record.blocked ? "unblock" : "block")} label={record.blocked ? "Restore booking access" : "Block future appointments"} />
    </details>}
  </>;
}
