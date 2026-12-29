import type Stripe from "stripe";
import type { Client } from "pg";
import { assertTestObject, type SandboxConfig } from "./config.ts";
import { one, type Inbox } from "./store.ts";
import { providerId, storeCash } from "./provider-sync.ts";

export async function refreshGroupCharge(db: Client, stripe: Stripe, _config: SandboxConfig, charge: Stripe.Charge, merchant?: string) {
  const known = await one<{ cents: number; application_fee: number }>(db,`select c.cents,
    (select coalesce(sum(l.booking_fee_cents),0)::int from group_pay.checkout_lines l where l.checkout_id=k.id) as application_fee
    from group_pay.charges c join group_pay.checkouts k on k.id=c.checkout_id join group_ops.quotes q on q.id=k.quote_id
    where c.id=$1 and q.merchant_account_id is not distinct from $2`,[charge.id,merchant??null]);
  if (!known) return;
  assertTestObject(charge);
  if (charge.amount_captured!==known.cents || charge.currency!=="usd") throw new Error("Group charge amount changed.");
  if (merchant) {
    const receipt = charge.receipt_url && new URL(charge.receipt_url);
    if (receipt && receipt.origin === "https://pay.stripe.com") {
      await db.query("update group_pay.charges set receipt_url=$2 where id=$1", [charge.id, receipt.href]);
    }
  }
  const ref=providerId(charge.balance_transaction);
  if (!ref) return;
  const cash=await stripe.balanceTransactions.retrieve(ref, {}, merchant ? { stripeAccount: merchant } : undefined);
  if (cash.currency!=="usd" || cash.amount!==known.cents || cash.amount-cash.fee!==cash.net ||
    providerId(cash.source)!==charge.id) throw new Error("Group processor balance does not reconcile.");
  if (merchant) {
    const fee = cash.fee_details.filter(detail => detail.type === "application_fee").reduce((sum, detail) => sum + detail.amount, 0);
    if (fee !== known.application_fee) throw new Error("Group cash has a different application fee.");
    await storeCash(db,merchant,cash);
  }
  await db.query(`update group_pay.charges set balance_transaction=$2,fee_cents=$3,net_cents=$4,
    availability=case when availability='available' then 'available' else $5 end,available_at=to_timestamp($6),
    refunded_cents=greatest(refunded_cents,$7) where id=$1`,
  [charge.id,cash.id,cash.fee,cash.net,cash.status,cash.available_on,charge.amount_refunded]);
}

export async function capturedGroupCheckout(db: Client, stripe: Stripe, config: SandboxConfig, intentId: string, sessionId?: string, merchant?: string) {
  const scope = merchant ? { stripeAccount: merchant } : undefined;
  const intent=await stripe.paymentIntents.retrieve(intentId, {}, scope);
  assertTestObject(intent);
  const attempt=intent.metadata.e2_checkout;
  if (!attempt || !/^[0-9a-f-]{36}$/i.test(attempt)) return;
  const row=await one<{ id: string; cents: number; session_id: string|null; application_fee: number }>(db,`select k.id,k.cents,k.session_id,
    (select coalesce(sum(l.booking_fee_cents),0)::int from group_pay.checkout_lines l where l.checkout_id=k.id) as application_fee
    from group_pay.checkouts k join group_ops.quotes q on q.id=k.quote_id
    where k.id=$1 and q.merchant_account_id is not distinct from $2`,[attempt,merchant??null]);
  if (!row) throw new Error("The group checkout has no durable attempt.");
  const knownSession=sessionId??row.session_id;
  const chargeId=providerId(intent.latest_charge);
  if (!knownSession || !chargeId) throw new Error("Awaiting group session or charge.");
  const [session,charge]=await Promise.all([stripe.checkout.sessions.retrieve(knownSession,{},scope),stripe.charges.retrieve(chargeId,{},scope)]);
  assertTestObject(session); assertTestObject(charge);
  if (!session.id.startsWith("cs_test_") || session.id!==row.session_id ||
    session.client_reference_id!==row.id || session.metadata?.e2_checkout!==row.id ||
    intent.metadata.e2_checkout!==row.id || session.status!=="complete" || session.payment_status!=="paid" ||
    intent.status!=="succeeded" || providerId(session.payment_intent)!==intent.id ||
    providerId(intent.latest_charge)!==charge.id || providerId(charge.payment_intent)!==intent.id ||
    !charge.paid || !charge.captured || charge.payment_method_details?.type!=="card" ||
    session.amount_total!==row.cents || intent.amount_received!==row.cents || charge.amount_captured!==row.cents ||
    session.currency!=="usd" || intent.currency!=="usd" || charge.currency!=="usd") {
    throw new Error("Group capture differs from the accepted sandbox installment.");
  }
  if (merchant && ((intent.application_fee_amount??0)!==row.application_fee ||
    (charge.application_fee_amount!=null && charge.application_fee_amount!==row.application_fee) ||
    charge.transfer || charge.transfer_data || intent.transfer_data)) {
    throw new Error("Group capture has an unexpected application fee or transfer.");
  }
  await db.query("select group_pay.apply_capture($1,$2,$3,$4,$5)",[row.id,session.id,intent.id,charge.id,row.cents]);
  await refreshGroupCharge(db,stripe,config,charge,merchant);
}

export async function syncGroupEvent(db: Client, stripe: Stripe, config: SandboxConfig, event: Inbox) {
  const merchant = event.account_id === config.platform ? undefined : event.account_id;
  const scope = merchant ? { stripeAccount: merchant } : undefined;
  if (event.kind==="checkout.session.completed") {
    const session=await stripe.checkout.sessions.retrieve(event.object_id,{},scope);
    if (!session.metadata?.e2_checkout || !session.payment_intent) return;
    return capturedGroupCheckout(db,stripe,config,providerId(session.payment_intent)!,session.id,merchant);
  }
  if (event.kind==="payment_intent.succeeded") return capturedGroupCheckout(db,stripe,config,event.object_id,undefined,merchant);
  if (event.kind==="checkout.session.expired") {
    await db.query(`update group_pay.checkouts k set state='expired' from group_ops.quotes q
      where q.id=k.quote_id and k.session_id=$1 and q.merchant_account_id is not distinct from $2
        and k.state in ('creating','open')`,[event.object_id,merchant??null]);
    return;
  }
  if (event.kind==="charge.refunded") return refreshGroupCharge(db,stripe,config,await stripe.charges.retrieve(event.object_id,{},scope),merchant);
  if (event.kind.startsWith("refund.")) {
    const refund=await stripe.refunds.retrieve(event.object_id,{},scope);
    const chargeId=providerId(refund.charge);
    if (!chargeId || !await one(db,`select 1 from group_pay.charges c join group_pay.checkouts k on k.id=c.checkout_id
      join group_ops.quotes q on q.id=k.quote_id where c.id=$1 and q.merchant_account_id is not distinct from $2`,[chargeId,merchant??null])) return;
    if (merchant) {
      const jobId = refund.metadata?.e2_refund;
      if (jobId && !await one(db,`select 1 from group_pay.refund_jobs j where j.id=$1 and j.charge_id=$2 and j.cents=$3
          and (j.provider_id is null or j.provider_id=$4) and group_pay.direct_refund_approved(j.id)`,
        [jobId,chargeId,refund.amount,refund.id])) throw new Error("Group refund does not match its original approval.");
      for (const value of [refund.balance_transaction,refund.failure_balance_transaction]) {
        const ref=providerId(value);
        if (ref) await storeCash(db,merchant,await stripe.balanceTransactions.retrieve(ref,{},scope));
      }
    }
    await db.query(`insert into group_pay.refunds(id,charge_id,cents,status,balance_transaction)
      values($1,$2,$3,$4,$5) on conflict(id) do update set status=excluded.status,balance_transaction=excluded.balance_transaction
      where group_pay.refunds.charge_id=excluded.charge_id and group_pay.refunds.cents=excluded.cents`,
    [refund.id,chargeId,refund.amount,refund.status,providerId(refund.balance_transaction)??null]);
    if (merchant && refund.metadata?.e2_refund) {
      await db.query(`update group_pay.refund_jobs set provider_id=$2,status=case when status='review' then status else 'submitted' end
        where id=$1 and (provider_id is null or provider_id=$2)`,[refund.metadata.e2_refund,refund.id]);
    }
    return refreshGroupCharge(db,stripe,config,await stripe.charges.retrieve(chargeId,{},scope),merchant);
  }
  if (event.kind.startsWith("charge.dispute.")) {
    const dispute=await stripe.disputes.retrieve(event.object_id,{},scope);
    assertTestObject(dispute);
    const chargeId=providerId(dispute.charge);
    if (!chargeId || !await one(db,`select 1 from group_pay.charges c join group_pay.checkouts k on k.id=c.checkout_id
      join group_ops.quotes q on q.id=k.quote_id where c.id=$1 and q.merchant_account_id is not distinct from $2`,[chargeId,merchant??null])) return;
    await db.query(`insert into group_pay.disputes(id,charge_id,cents,status,reason,response_due_at)
      values($1,$2,$3,$4,$5,to_timestamp($6))
      on conflict(id) do update set status=excluded.status,reason=excluded.reason,response_due_at=excluded.response_due_at where group_pay.disputes.charge_id=excluded.charge_id and group_pay.disputes.cents=excluded.cents`,
    [dispute.id,chargeId,dispute.amount,dispute.status,dispute.reason,dispute.evidence_details?.due_by || null]);
    await db.query("update group_pay.charges set disputed_cents=$2 where id=$1",
      [chargeId,dispute.status==="won"?0:dispute.amount]);
    return;
  }
  if (event.kind.startsWith("transfer.")) {
    const transfer=await stripe.transfers.retrieve(event.object_id);
    assertTestObject(transfer);
    const row=await one<{ id:string;cents:number;account_id:string;charge_id:string }>(db,
      `select t.id,t.cents,s.account_id,t.charge_id from group_pay.transfers t
      join stripe_sandbox.sellers s on s.business_id=t.business_id where t.provider_id=$1`,[transfer.id]);
    if (!row) return;
    if (transfer.amount!==row.cents || transfer.currency!=="usd" || providerId(transfer.destination)!==row.account_id ||
      providerId(transfer.source_transaction)!==row.charge_id) throw new Error("Group transfer differs from the released guest lot.");
    let available=false;
    const destinationPayment=providerId(transfer.destination_payment);
    if (destinationPayment) {
      const charge=await stripe.charges.retrieve(destinationPayment,{}, {stripeAccount:row.account_id});
      const ref=providerId(charge.balance_transaction);
      if (ref) {
        const transaction=await stripe.balanceTransactions.retrieve(ref,{}, {stripeAccount:row.account_id});
        available=transaction.status==="available" && transaction.net>=row.cents-transfer.amount_reversed;
      }
    }
    await db.query("update group_pay.transfers set reversed_cents=greatest(reversed_cents,$2),connected_available=connected_available or $3 where id=$1",
      [row.id,transfer.amount_reversed,available]);
  }
}
