import type Stripe from "stripe";
import type { Client } from "pg";
import { assertTestObject, type SandboxConfig } from "./config.ts";
import { one, type Inbox } from "./store.ts";
import { providerId } from "./provider-sync.ts";

export async function refreshGroupCharge(db: Client, stripe: Stripe, config: SandboxConfig, charge: Stripe.Charge) {
  const known = await one<{ cents: number }>(db,"select cents from group_pay.charges where id=$1",[charge.id]);
  if (!known) return;
  assertTestObject(charge);
  if (charge.amount_captured!==known.cents || charge.currency!=="usd") throw new Error("Group charge amount changed.");
  const ref=providerId(charge.balance_transaction);
  if (!ref) return;
  const cash=await stripe.balanceTransactions.retrieve(ref);
  if (cash.currency!=="usd" || cash.amount!==known.cents || cash.amount-cash.fee!==cash.net ||
    providerId(cash.source)!==charge.id) throw new Error("Group processor balance does not reconcile.");
  await db.query(`update group_pay.charges set balance_transaction=$2,fee_cents=$3,net_cents=$4,
    availability=case when availability='available' then 'available' else $5 end,available_at=to_timestamp($6),
    refunded_cents=greatest(refunded_cents,$7) where id=$1`,
  [charge.id,cash.id,cash.fee,cash.net,cash.status,cash.available_on,charge.amount_refunded]);
}

export async function capturedGroupCheckout(db: Client, stripe: Stripe, config: SandboxConfig, intentId: string, sessionId?: string) {
  const intent=await stripe.paymentIntents.retrieve(intentId);
  assertTestObject(intent);
  const attempt=intent.metadata.e2_checkout;
  if (!attempt || !/^[0-9a-f-]{36}$/i.test(attempt)) return;
  const row=await one<{ id: string; cents: number; session_id: string|null }>(db,"select id,cents,session_id from group_pay.checkouts where id=$1",[attempt]);
  if (!row) throw new Error("The group checkout has no durable attempt.");
  const knownSession=sessionId??row.session_id;
  const chargeId=providerId(intent.latest_charge);
  if (!knownSession || !chargeId) throw new Error("Awaiting group session or charge.");
  const [session,charge]=await Promise.all([stripe.checkout.sessions.retrieve(knownSession),stripe.charges.retrieve(chargeId)]);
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
  await db.query("select group_pay.apply_capture($1,$2,$3,$4,$5)",[row.id,session.id,intent.id,charge.id,row.cents]);
  await refreshGroupCharge(db,stripe,config,charge);
}

export async function syncGroupEvent(db: Client, stripe: Stripe, config: SandboxConfig, event: Inbox) {
  if (event.kind==="checkout.session.completed") {
    const session=await stripe.checkout.sessions.retrieve(event.object_id);
    if (!session.metadata?.e2_checkout || !session.payment_intent) return;
    return capturedGroupCheckout(db,stripe,config,providerId(session.payment_intent)!,session.id);
  }
  if (event.kind==="payment_intent.succeeded") return capturedGroupCheckout(db,stripe,config,event.object_id);
  if (event.kind==="checkout.session.expired") {
    await db.query("update group_pay.checkouts set state='expired' where session_id=$1 and state in ('creating','open')",[event.object_id]);
    return;
  }
  if (event.kind==="charge.refunded") return refreshGroupCharge(db,stripe,config,await stripe.charges.retrieve(event.object_id));
  if (event.kind.startsWith("refund.")) {
    const refund=await stripe.refunds.retrieve(event.object_id);
    const chargeId=providerId(refund.charge);
    if (!chargeId || !await one(db,"select 1 from group_pay.charges where id=$1",[chargeId])) return;
    await db.query(`insert into group_pay.refunds(id,charge_id,cents,status,balance_transaction)
      values($1,$2,$3,$4,$5) on conflict(id) do update set status=excluded.status,balance_transaction=excluded.balance_transaction
      where group_pay.refunds.charge_id=excluded.charge_id and group_pay.refunds.cents=excluded.cents`,
    [refund.id,chargeId,refund.amount,refund.status,providerId(refund.balance_transaction)??null]);
    return refreshGroupCharge(db,stripe,config,await stripe.charges.retrieve(chargeId));
  }
  if (event.kind.startsWith("charge.dispute.")) {
    const dispute=await stripe.disputes.retrieve(event.object_id);
    assertTestObject(dispute);
    const chargeId=providerId(dispute.charge);
    if (!chargeId || !await one(db,"select 1 from group_pay.charges where id=$1",[chargeId])) return;
    await db.query(`insert into group_pay.disputes(id,charge_id,cents,status) values($1,$2,$3,$4)
      on conflict(id) do update set status=excluded.status where group_pay.disputes.charge_id=excluded.charge_id and group_pay.disputes.cents=excluded.cents`,
    [dispute.id,chargeId,dispute.amount,dispute.status]);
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
