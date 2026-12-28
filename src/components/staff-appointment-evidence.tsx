import { z } from "zod";
import { bookingTime, policyDeadlines } from "@/lib/booking-format";
import { guidanceLines } from "@/lib/booking-guidance";
import { money } from "@/lib/format";
import { sessionClient } from "@/lib/supabase";

const evidence = z.object({
  timezone: z.string(),
  schedule: z.array(z.object({ kind: z.string(), at: z.string(), actor: z.string() })),
  notifications: z.array(z.object({
    kind: z.string(), state: z.string(), created_at: z.string(), sent_at: z.string().nullable(),
    delivery: z.array(z.object({ kind: z.string(), at: z.string() })),
  })),
  payments: z.array(z.object({
    reference: z.string(), phase: z.string(), gross: z.number(), refund_cents: z.number(), status: z.string(), at: z.string(),
  })),
});
const acceptedPolicies = z.array(z.object({
  quote: z.string(), acceptedAt: z.string(),
  authority: z.literal("customer").optional(), startsAt: z.string().optional(),
  timezone: z.string().optional(), serviceCents: z.number().optional(),
  policy: z.object({ business_policy_version: z.string().nullish(), service_policy_version: z.string().nullish() }).passthrough(),
}));

export async function StaffAppointmentEvidence({ id }: { id: string }) {
  const client = await sessionClient();
  const [record, policies] = await Promise.all([
    client.rpc("read_booking_evidence", { wanted: id }),
    client.rpc("booking_policy_evidence", { wanted: id }),
  ]);
  const details = evidence.safeParse(record.data);
  const accepted = acceptedPolicies.safeParse(policies.data);
  if (!details.success || !accepted.success) return <p>Appointment evidence is temporarily unavailable.</p>;

  const { timezone, schedule, notifications, payments } = details.data;
  const time = (value: string) => bookingTime(value, timezone);
  const label = (value: string) => value.replaceAll("_", " ");

  return <section className="fv-card fv-stack">
    <h2>Appointment evidence</h2>
    <h3>Accepted policies</h3>
    {accepted.data.length ? <ul className="fv-records">{accepted.data.map(row => {
      const terms = guidanceLines(row.policy);
      const deadlines = row.startsAt ? policyDeadlines(row.policy, row.startsAt, row.timezone ?? timezone) : [];
      return <li key={row.quote}>
        <div className="fv-stack">
          <div>
            <strong>{row.authority === "customer" ? "Customer accepted" : "Accepted"} {time(row.acceptedAt)}</strong>
            <p>Quote {row.quote}{row.serviceCents !== undefined && ` · ${money(row.serviceCents)} service price`}</p>
            {row.startsAt && <p>Agreed time {bookingTime(row.startsAt, row.timezone ?? timezone)}</p>}
            {row.policy.business_policy_version && <p>Business policy {row.policy.business_policy_version}</p>}
            {row.policy.service_policy_version && <p>Service policy {row.policy.service_policy_version}</p>}
          </div>
          {(terms.length > 0 || deadlines.length > 0) && <details>
            <summary>Accepted policy terms</summary>
            <ul className="fv-records">
              {terms.map((line, index) => <li key={index}>{line}</li>)}
              {deadlines.map(deadline =>
                <li key={deadline.label}><span>{deadline.label}</span><span>{deadline.time}</span></li>)}
            </ul>
          </details>}
        </div>
      </li>;
    })}</ul> : <p>No structured policy acceptance recorded.</p>}
    <h3>Appointment changes</h3>
    <ul className="fv-records">{schedule.map((row, index) => <li key={index}>
      <span>{label(row.kind)} · {row.actor}</span><span>{time(row.at)}</span>
    </li>)}</ul>
    <h3>Payments and refunds</h3>
    {payments.length ? <ul className="fv-records">{payments.map(row => <li key={row.reference}>
      <div><strong>{label(row.phase)} · {money(row.gross)}</strong>
        <p>{label(row.status)} · {time(row.at)}</p>
        {row.refund_cents > 0 && <p>Refunded {money(row.refund_cents)}</p>}
      </div>
    </li>)}</ul> : <p>No sandbox payments recorded.</p>}
    <h3>Notification history</h3>
    {notifications.length ? <ul className="fv-records">{notifications.map((row, index) => <li key={index}>
      <div><strong>{label(row.kind)}</strong><p>Job created {time(row.created_at)}</p>
        <p>{row.state === "sent" ? "Submitted to provider" : label(row.state)}{row.sent_at && ` · ${time(row.sent_at)}`}</p>
        {row.delivery.map((event, eventIndex) => <p key={eventIndex}>{label(event.kind)} · {time(event.at)}</p>)}
      </div>
    </li>)}</ul> : <p>No customer notifications recorded.</p>}
  </section>;
}
