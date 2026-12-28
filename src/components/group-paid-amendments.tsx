import { randomUUID } from "node:crypto";
import { bookingTime } from "@/lib/booking-format";
import { money } from "@/lib/format";
import { requireIdentity } from "@/lib/session";
import { decidePaidGroupAmendment, proposePaidGroupAmendment } from "@/app/group-payment-actions";
import { GroupStartFields } from "./group-forms";
import { GroupAmendmentForm } from "./group-amendment-form";

type PaidAmendment = {
  id: string;
  guest: string;
  version: number;
  oldPrice: number;
  newPrice: number;
  oldMinutes: number;
  newMinutes: number;
  oldStart: string;
  newStart: string;
  reason: string;
  decision: "accepted" | "declined" | null;
  mayDecide: boolean;
};

export async function GroupPaidAmendments({ id, timezone, editablePlaces }: {
  id: string;
  timezone: string;
  editablePlaces: { id: string; name: string }[];
}) {
  const { client } = await requireIdentity();
  const { data, error } = await client.rpc("group_read_paid_amendments", { wanted: id });
  if (error) return <p role="status">Proposed changes are temporarily unavailable.</p>;
  const proposals = (data ?? []) as PaidAmendment[];
  if (!editablePlaces.length && !proposals.length) return null;
  return <section className="fv-card fv-stack">
    <h2>Proposed changes to paid appointments</h2>
    <p>The confirmed appointment and payment terms stay in effect while changes are reviewed.</p>
    {editablePlaces.length > 0 && <details>
      <summary>Propose a change</summary>
      <GroupAmendmentForm action={proposePaidGroupAmendment.bind(null, id, randomUUID())} label="Send proposal">
        <label className="fv-field">Participant
          <select name="place" required defaultValue="">
            <option value="" disabled>Select participant</option>
            {editablePlaces.map(place => <option value={place.id} key={place.id}>{place.name}</option>)}
          </select>
        </label>
        <label className="fv-field">Revised service price (USD)<input name="price" inputMode="decimal" required /></label>
        <label className="fv-field">Revised duration (minutes)<input name="minutes" type="number" min={5} max={720} required /></label>
        <GroupStartFields />
        <label className="fv-field">Reason for change<textarea name="reason" maxLength={1000} required /></label>
      </GroupAmendmentForm>
    </details>}
    {proposals.map(proposal => {
      const delta = proposal.newPrice - proposal.oldPrice;
      return <article className="fv-record fv-stack" key={proposal.id}>
        <h3>{editablePlaces.find(place => place.id === proposal.guest)?.name ?? "Appointment change"} · Version {proposal.version}</h3>
        <p>{bookingTime(proposal.oldStart, timezone)} · {proposal.oldMinutes} min · {money(proposal.oldPrice)}</p>
        <p>Proposed {bookingTime(proposal.newStart, timezone)} · {proposal.newMinutes} min · {money(proposal.newPrice)}</p>
        {delta !== 0 && <p>{delta > 0 ? "Proposed additional amount" : "Potential refund after review"} · {money(Math.abs(delta))}</p>}
        <p>{proposal.reason}</p>
        <p>{proposal.decision === "accepted" ? "Participant accepted · Staff review pending" : proposal.decision === "declined" ? "Declined" : "Awaiting participant review"}</p>
        {proposal.mayDecide && <GroupAmendmentForm action={decidePaidGroupAmendment.bind(null, id, proposal.id)} label="Record decision">
          <label className="fv-field">Your decision
            <select name="decision" required defaultValue="">
              <option value="" disabled>Select a decision</option>
              <option value="accept">Accept proposed terms</option>
              <option value="decline">Decline proposed terms</option>
            </select>
          </label>
        </GroupAmendmentForm>}
      </article>;
    })}
  </section>;
}
