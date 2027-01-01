"use client";

import { LegalConsent } from "@/components/legal-consent";
import { useState } from "react";
import { money } from "@/lib/format";
import type { GroupPayment } from "@/lib/group-payments";
import { acceptGroupPlace, attestGroupAuthority, authorizeGroupBalance, authorizeGroupCoverage, cancelRepresentedGroupPlace, changeGroupPaymentMode, completeGroupGuest, openGroupCheckout, recordGroupExternal } from "@/app/group-payment-actions";
import { ActionForm, Submit } from "./forms";

const refundLabels = {
  requested: "Refund requested",
  awaiting_funding: "Refund awaiting merchant funds",
  submitted: "Refund submitted to Stripe",
  pending: "Refund pending at Stripe",
  succeeded: "Refund confirmed by Stripe",
  review: "Refund needs review",
};

export function GroupPaymentPanel({group,payment}:{group:{id:string;role:"organizer"|"stylist"|"guest";cancelled:boolean};payment:GroupPayment}) {
  const [filter,setFilter] = useState("all");
  if (!payment.state) return null;
  const manager=group.role!=="guest";
  const organizer=group.role==="organizer";
  const cancelledPlaces=new Set(payment.cases?.map(item=>item.guest)??[]);
  const cancelled=(guest: GroupPayment["guests"][number])=>!!payment.direct && !guest.completed &&
    (group.cancelled || cancelledPlaces.has(guest.id) || cancelledPlaces.has(null));
  const payable=payment.guests.filter(guest=>!cancelled(guest));
  const feeDue=payment.direct
    ? payable.reduce((sum,guest)=>sum+Math.max((guest.bookingFee??0)-(guest.bookingFeePaid??0),0),0)
    : Math.max((payment.fee??0)-(payment.feePaid??0),0);
  const collected=payment.guests.reduce((sum,g)=>sum+g.depositPaid+g.balancePaid,0)+(payment.feePaid??0);
  const depositsDue=payable.reduce((sum,g)=>sum+Math.max(g.deposit-g.depositPaid,0),0)+feeDue;
  const balancesDue=payable.reduce((sum,g)=>sum+Math.max(g.balance-g.balancePaid,0),0);
  const due=depositsDue+balancesDue;
  const balancesDueNow=payable.filter(g=>g.completed).reduce((sum,g)=>sum+Math.max(g.balance-g.balancePaid,0),0);
  const visible=payment.guests.filter(g=>{
    if (cancelled(g)) return filter==="all" || filter==="cancelled";
    const needsPayment=g.depositPaid<g.deposit || (g.bookingFeePaid??0)<(g.bookingFee??0) || (g.completed && g.balancePaid<g.balance);
    switch(filter){
      case "approval": return !g.accepted;
      case "payment": return !!g.accepted && needsPayment;
      case "ready": return !!g.accepted && !needsPayment && !g.completed;
      case "completed": return !!g.completed;
      case "cancelled": return false;
      default: return true;
    }
  });
  return <section className="fv-card fv-stack">
    <h2>Group payments · Stripe sandbox</h2>
    <p><strong>{group.cancelled ? "Group cancelled" : payment.state === "provisional" ? "Provisional, awaiting deposits" : payment.state === "confirmed" ? "Deposits confirmed" : "Payment review required"}</strong></p>
    {payment.deadline && <p>Deposit deadline: {new Date(payment.deadline).toLocaleString()}</p>}
    {payment.policy && <p>{payment.policy.version === "pilot_24h" && payment.policy.fullRefundBefore
      ? `Accepted cancellation rule: full deposit and ${payment.direct ? "booking fee" : "protection fee"} refund for stylist cancellation or customer cancellation by ${new Date(payment.policy.fullRefundBefore).toLocaleString()}. Later money changes require human review.`
      : "This earlier agreement has no structured cancellation cutoff. Financial cancellation needs human review."}</p>}
    {manager && <p>Recorded paid {money(collected)} · Deposits due {money(depositsDue)} · Final due now {money(balancesDueNow)} · Future final balances {money(balancesDue-balancesDueNow)} · Total outstanding {money(due)} · {payment.direct ? "Shared booking fee" : "One group protection fee"} {money(payment.fee??0)} ({money(payment.feePaid??0)} collected).</p>}
    {payment.cases?.length>0 && <ul className="fv-unlisted fv-stack">{payment.cases.map((item,index)=><li key={index} className="fv-record">
      Cancellation: {item.outcome.replaceAll("_"," ")} · {item.status.replaceAll("_"," ")} · Deposit {money(item.deposit)}{item.fee!==null ? ` · Fee ${money(item.fee)}` : ""}
    </li>)}</ul>}
    {!!payment.receipts?.length && <ul className="fv-unlisted fv-stack" aria-label="Your Stripe payment records">
      {payment.receipts.map((receipt,index)=><li key={index} className="fv-record">
        {receipt.phase==="deposit" ? "Deposit payment" : "Service balance payment"} · {money(receipt.amount)}
        {receipt.refunded>0 && <> · {money(receipt.refunded)} refunded</>}
        {receipt.refundStatus && (receipt.refundStatus!=="succeeded" || receipt.refunded===0) && <> · {refundLabels[receipt.refundStatus]}</>}
        {receipt.url?.startsWith("https://pay.stripe.com/") && <> · <a href={receipt.url} rel="noreferrer" target="_blank">Stripe receipt</a></>}
      </li>)}
    </ul>}
    {organizer && !group.cancelled && payment.state==="provisional" && <ActionForm action={changeGroupPaymentMode.bind(null,group.id)}>
      {(_,pending)=><>
        <label className="fv-field">Who pays deposits?
          <select name="mode" defaultValue={payment.mode??"organizer"}>
            <option value="organizer">I pay the group</option><option value="guests">Guests pay their places</option>
          </select>
        </label>
        <Submit pending={pending}>Set payment mode</Submit>
      </>}
    </ActionForm>}
    {payment.direct && manager && <label className="fv-field">Filter participants
      <select value={filter} onChange={event=>setFilter(event.target.value)}>
        <option value="all">All participants</option>
        <option value="approval">Needs quote approval</option>
        <option value="payment">Needs payment</option>
        <option value="ready">Ready</option>
        <option value="completed">Completed</option>
        <option value="cancelled">Cancelled</option>
      </select>
    </label>}
    {!visible.length && <p role="status">No participants match this filter.</p>}
    <ul className="fv-unlisted fv-stack">{visible.map(g=><li className="fv-record fv-stack" key={g.id}>
      <strong>{g.name}</strong>
      {cancelled(g) ? <p>Cancelled · No further payment due</p> : <>
      <p>Deposit {money(g.depositPaid)} of {money(g.deposit)} · Balance {money(g.balancePaid)} of {money(g.balance)}</p>
      {payment.direct && <p>Allocated booking fee {money(g.bookingFeePaid??0)} of {money(g.bookingFee??0)} · {g.accepted ? "Quote accepted" : "Quote approval needed"}</p>}
      {payment.direct && organizer && g.mayAttest && !g.authority && !g.accepted && <details><summary>Record who can accept for {g.name}</summary>
        <ActionForm action={attestGroupAuthority.bind(null,group.id,g.id)}>
          {(_,pending)=><>
            <label className="fv-field">I am this participant’s
              <select name="authority" defaultValue="self">
                <option value="self">Service recipient</option>
                <option value="organizer_managed">Authorized representative</option>
                <option value="guardian">Authorized guardian</option>
              </select>
            </label>
            <LegalConsent scope="guardian" />
            <label className="fv-check"><input type="checkbox" name="authority-consent" required/>I confirm I have authority to accept service terms for this participant.</label>
            <Submit pending={pending}>Record authority</Submit>
          </>}
        </ActionForm>
      </details>}
      {payment.direct && payment.quoteId && g.mayAccept && !g.accepted && <ActionForm action={acceptGroupPlace.bind(null,group.id,payment.quoteId,g.id)}>
        {(_,pending)=><>
          <LegalConsent scope="group" />
          <label className="fv-check"><input type="checkbox" name="place-consent" required/>I accept this participant’s quoted service, appointment time, preparation instructions and cancellation terms.</label>
          <Submit pending={pending}>Accept quote for {g.name}</Submit>
        </>}
      </ActionForm>}
      {payment.direct && organizer && g.authority && g.mayAccept && !g.completed && <details>
        <summary>Cancel {g.name}’s place</summary>
        <ActionForm action={cancelRepresentedGroupPlace.bind(null,group.id,g.id)}>
          {(_,pending)=><>
            <label className="fv-check"><input type="checkbox" name="confirm-cancellation" required /> Confirm this participant’s cancellation.</label>
            <Submit pending={pending}>Cancel place</Submit>
          </>}
        </ActionForm>
      </details>}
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
      {payment.direct && organizer && g.completed && g.balancePaid<g.balance && !g.externalStatus && <ActionForm action={authorizeGroupBalance.bind(null,group.id,g.id)}>
        {(_,pending)=><>
          <label className="fv-field">Separately sponsor {g.name}’s balance up to
            <input type="number" name="balance-limit" min="0.50" max="10000" step="0.01" required placeholder={money(g.balance-g.balancePaid)} />
          </label>
          <LegalConsent scope="group-payment" />
          <label className="fv-check"><input type="checkbox" name="balance-consent" required />
            I separately authorize this balance sponsorship. Paying the deposit did not authorize this amount.
          </label>
          <Submit pending={pending}>Authorize balance sponsorship</Submit>
        </>}
      </ActionForm>}
      {organizer && payment.mode==="guests" && payment.state==="provisional" && g.authority!=="self" && !g.covered && g.depositPaid<g.deposit &&
        <ActionForm action={authorizeGroupCoverage.bind(null,group.id,g.id)}>
          {(_,pending)=><>
          {payment.direct && <>
            <input type="hidden" name="direct-sponsorship" value="on"/>
            <label className="fv-field">Deposit contribution in dollars (optional)
              <input type="number" name="sponsor-limit" min="0.01" max="50" step="0.01" placeholder="Full unpaid deposit"/>
            </label>
            <label className="fv-check"><input type="checkbox" name="sponsor-fee" defaultChecked/>Include this participant’s share of the group fee</label>
          </>}
          <LegalConsent scope="group-payment" />
          <label className="fv-check"><input type="checkbox" name="coverage-consent" required/>
            I voluntarily agree to pay {g.name}’s outstanding deposit. I will confirm the exact amount in sandbox checkout.
          </label><Submit pending={pending}>Authorize shortfall coverage</Submit></>}
        </ActionForm>}
      {group.role==="stylist" && payment.state==="confirmed" && !g.completed &&
        <ActionForm action={completeGroupGuest.bind(null,group.id,g.id)}>
          {(_,pending)=><Submit pending={pending}>Mark {g.name} complete</Submit>}
        </ActionForm>}
      </>}
    </li>)}</ul>
    {!group.cancelled && payable.length>0 && group.role!=="stylist" && (group.role==="organizer" || payment.mode==="guests") &&
      ["provisional","confirmed"].includes(payment.state) && <>
      <p>Checkout uses test cards only. Your guest details remain private from other guests.</p>
      {payment.state==="provisional" && <ActionForm action={openGroupCheckout.bind(null,group.id,"deposit")}>
        {(_,pending)=><><LegalConsent scope="group-payment" />
          <label className="fv-check"><input type="checkbox" name="sandbox-consent" required/>
          I consent to my eligible deposit obligations and any allocated group booking fee in Stripe sandbox.
        </label><Submit pending={pending}>Open sandbox deposit checkout</Submit></>}
      </ActionForm>}
      {payment.state==="confirmed" && payment.guests.some(g=>g.completed && g.balancePaid<g.balance) &&
        <ActionForm action={openGroupCheckout.bind(null,group.id,"balance")}>
          {(_,pending)=><><LegalConsent scope="group-payment" />
            <label className="fv-check"><input type="checkbox" name="sandbox-consent" required/>
              I consent to my eligible final service balance in Stripe sandbox.
          </label><Submit pending={pending}>Open sandbox balance checkout</Submit></>}
        </ActionForm>}
    </>}
  </section>;
}
