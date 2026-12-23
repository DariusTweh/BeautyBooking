"use client";
import { money } from "@/lib/format";
import type { GroupPayment } from "@/lib/group-payments";
import { authorizeGroupCoverage, changeGroupPaymentMode, completeGroupGuest, openGroupCheckout, recordGroupExternal } from "@/app/group-payment-actions";
import { ActionForm, Submit } from "./forms";

export function GroupPaymentPanel({group,payment}:{group:{id:string;role:"organizer"|"stylist"|"guest"};payment:GroupPayment}) {
  if (!payment.state) return null;
  const manager=group.role!=="guest";
  const organizer=group.role==="organizer";
  const due=payment.guests.reduce((sum,g)=>sum+Math.max(g.deposit-g.depositPaid,0)+Math.max(g.balance-g.balancePaid,0),0)
    +(payment.fee===null ? 0 : Math.max(payment.fee-(payment.feePaid??0),0));
  const collected=payment.guests.reduce((sum,g)=>sum+g.depositPaid+g.balancePaid,0)+(payment.feePaid??0);
  const depositsDue=payment.guests.reduce((sum,g)=>sum+Math.max(g.deposit-g.depositPaid,0),0)
    +(payment.fee===null ? 0 : Math.max(payment.fee-(payment.feePaid??0),0));
  const balancesDue=payment.guests.reduce((sum,g)=>sum+Math.max(g.balance-g.balancePaid,0),0);
  const balancesDueNow=payment.guests.filter(g=>g.completed).reduce((sum,g)=>sum+Math.max(g.balance-g.balancePaid,0),0);
  return <section className="panel stack">
    <h2>Group payments · Stripe sandbox</h2>
    <p><strong>{payment.state === "provisional" ? "Provisional, awaiting deposits" : payment.state === "confirmed" ? "Deposits confirmed" : "Payment review required"}</strong></p>
    {payment.deadline && <p>Deposit deadline: {new Date(payment.deadline).toLocaleString()}</p>}
    {payment.policy && <p>{payment.policy.version === "pilot_24h" && payment.policy.fullRefundBefore
      ? `Accepted cancellation rule: full deposit and protection fee refund for stylist cancellation or customer cancellation by ${new Date(payment.policy.fullRefundBefore).toLocaleString()}. Later money changes require human review.`
      : "This earlier agreement has no structured cancellation cutoff. Financial cancellation needs human review."}</p>}
    {manager && <p>Recorded paid {money(collected)} · Deposits due {money(depositsDue)} · Final due now {money(balancesDueNow)} · Future final balances {money(balancesDue-balancesDueNow)} · Total outstanding {money(due)} · One group protection fee {money(payment.fee??0)} ({money(payment.feePaid??0)} collected).</p>}
    {payment.cases?.length>0 && <ul className="unlisted stack">{payment.cases.map((item,index)=><li key={index} className="booking-summary">
      Financial review: {item.outcome.replaceAll("_"," ")} · {item.status.replaceAll("_"," ")} · Deposit {money(item.deposit)}{item.fee!==null ? ` · Fee ${money(item.fee)}` : ""}
    </li>)}</ul>}
    {organizer && payment.state==="provisional" && <ActionForm action={changeGroupPaymentMode.bind(null,group.id)}>
      {(_,pending)=><>
        <label className="field">Who pays deposits?
          <select name="mode" defaultValue={payment.mode??"organizer"}>
            <option value="organizer">I pay the group</option><option value="guests">Guests pay their places</option>
          </select>
        </label>
        <Submit pending={pending}>Set payment mode</Submit>
      </>}
    </ActionForm>}
    <ul className="unlisted stack">{payment.guests.map(g=><li className="booking-summary stack" key={g.id}>
      <strong>{g.name}</strong>
      <p>Deposit {money(g.depositPaid)} of {money(g.deposit)} · Balance {money(g.balancePaid)} of {money(g.balance)}</p>
      <p>{g.completed ? `Service completed · Final balance due now${g.dueAt ? ` (since ${new Date(g.dueAt).toLocaleString()})` : ""}` : "Service pending"}{g.covered ? " · Organizer voluntarily covers this place" : ""}</p>
      {g.completed && g.balancePaid<g.balance && payment.recoveryUntil && <p>Overdue recovery and support window ends {new Date(payment.recoveryUntil).toLocaleString()}. This is not the payment due date.</p>}
      {g.externalPaid>0 && <p>Confirmed external balance {money(g.externalPaid)} · No Stripe transfer from that amount.</p>}
      {g.externalStatus==="reported" && <p>External balance reported; awaiting organizer confirmation.</p>}
      {g.externalStatus==="contested" && <p>External balance contested; support review required.</p>}
      {payment.externalAllowed && group.role==="stylist" && g.completed && g.balancePaid<g.balance && !g.externalStatus &&
        <ActionForm action={recordGroupExternal.bind(null,group.id,g.id,"report")}>
          {(_,pending)=><Submit pending={pending}>Report {g.name}’s direct-client balance paid externally</Submit>}
        </ActionForm>}
      {payment.externalAllowed && organizer && g.externalStatus==="reported" && <>
        <ActionForm action={recordGroupExternal.bind(null,group.id,g.id,"confirm")}>
          {(_,pending)=><Submit pending={pending}>Confirm external payment for {g.name}</Submit>}
        </ActionForm>
        <ActionForm action={recordGroupExternal.bind(null,group.id,g.id,"contest")}>
          {(_,pending)=><Submit pending={pending}>Contest external payment for {g.name}</Submit>}
        </ActionForm>
      </>}
      {organizer && payment.mode==="guests" && payment.state==="provisional" && !g.covered && g.depositPaid<g.deposit &&
        <ActionForm action={authorizeGroupCoverage.bind(null,group.id,g.id)}>
          {(_,pending)=><><label className="check-label"><input type="checkbox" name="coverage-consent" required/>
            I voluntarily agree to pay {g.name}’s outstanding deposit. I will confirm the exact amount in sandbox checkout.
          </label><Submit pending={pending}>Authorize shortfall coverage</Submit></>}
        </ActionForm>}
      {group.role==="stylist" && payment.state==="confirmed" && !g.completed &&
        <ActionForm action={completeGroupGuest.bind(null,group.id,g.id)}>
          {(_,pending)=><Submit pending={pending}>Mark {g.name} complete</Submit>}
        </ActionForm>}
    </li>)}</ul>
    {group.role!=="stylist" && (group.role==="organizer" || payment.mode==="guests") &&
      ["provisional","confirmed"].includes(payment.state) && <>
      <p>Checkout uses test cards only. Your guest details remain private from other guests.</p>
      {payment.state==="provisional" && <ActionForm action={openGroupCheckout.bind(null,group.id,"deposit")}>
        {(_,pending)=><><label className="check-label"><input type="checkbox" name="sandbox-consent" required/>
          I consent to the currently outstanding deposit and any one organizer-assigned group protection fee in Stripe sandbox.
        </label><Submit pending={pending}>Open sandbox deposit checkout</Submit></>}
      </ActionForm>}
      {payment.state==="confirmed" && payment.guests.some(g=>g.completed && g.balancePaid<g.balance) &&
        <ActionForm action={openGroupCheckout.bind(null,group.id,"balance")}>
          {(_,pending)=><><label className="check-label"><input type="checkbox" name="sandbox-consent" required/>
            I consent to my eligible final service balance in Stripe sandbox.
          </label><Submit pending={pending}>Open sandbox balance checkout</Submit></>}
        </ActionForm>}
    </>}
  </section>;
}
