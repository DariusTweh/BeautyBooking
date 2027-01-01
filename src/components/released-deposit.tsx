import { randomUUID } from "node:crypto";
import { classifyReleasedDeposit } from "@/app/operational-actions";
import { money } from "@/lib/format";
import { policyObject } from "@/lib/stylist-policy";
import { sessionClient } from "@/lib/supabase";
import { OperationalForm } from "./operational-forms";

export async function ReleasedDeposit({ booking, staff = false }: { booking: string; staff?: boolean }) {
  const client = await sessionClient();
  const { data } = await client.rpc("favored_release_financial_decision", { wanted: booking });
  const record = policyObject(data);
  const decisions = Array.isArray(record.decisions) ? record.decisions.map(policyObject) : [];
  const review = staff && record.can_review === true && !decisions.some(decision => decision.kind !== "voluntary_recovery");
  const recovery = !staff && record.can_offer === true;
  if (!review && !recovery && decisions.length === 0) return null;
  return <section className="fv-card fv-stack">
    <h2>{staff ? "Deposit disposition" : "Recovery refund"}</h2>
    {recovery && <p>The slot was rebooked and a replacement deposit was collected. Eligible retained deposit {money(Number(record.eligible_principal))}.</p>}
    {(review || recovery) && <OperationalForm action={classifyReleasedDeposit.bind(null, booking, randomUUID())}
      label={staff ? "Record financial decision" : "Submit voluntary refund"}>
      {review ? <label className="fv-field">Financial classification
        <select name="classification" required defaultValue=""><option value="" disabled>Select a decision</option>
          <option value="financially_invalidated">Financially invalidated no-show</option>
          <option value="reliability_only">Reliability-only exception</option>
        </select>
      </label> : <>
        <input type="hidden" name="classification" value="voluntary_recovery" />
        <label className="fv-field">Refund amount in dollars
          <input name="refund" type="number" step="0.01" min="0.01" max={Number(record.eligible_principal) / 100} required />
        </label>
      </>}
      <label className="fv-field">Reason<textarea name="note" required rows={2} maxLength={2000} /></label>
    </OperationalForm>}
    {decisions.map(decision => <div className="fv-record" key={String(decision.at)}>
      <p>{String(decision.kind).replaceAll("_", " ")} · {money(Number(decision.principal))} deposit · {money(Number(decision.fee))} booking fee</p>
      <p>{String(decision.note)}</p>
    </div>)}
  </section>;
}
