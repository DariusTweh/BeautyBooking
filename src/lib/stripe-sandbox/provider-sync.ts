import type { Client } from "pg";
import type Stripe from "stripe";
import { assertTestObject, type SandboxConfig } from "./config.ts";
import { atomic, checkoutSelect, one, type CheckoutRow, type Inbox, type Job } from "./store.ts";

type Linked = string | { id: string } | null | undefined;
export const providerId = (value: Linked) => typeof value === "string" ? value : value?.id;

export type Cash = { id: string; amount: number; net: number; fee: number; status: string };

export async function storeCash(db: Client, account: string, transaction: Stripe.BalanceTransaction) {
  if (transaction.currency !== "usd" || ![transaction.amount, transaction.fee, transaction.net].every(Number.isSafeInteger) ||
      transaction.amount - transaction.fee !== transaction.net) throw new Error("Provider balance transaction does not reconcile in USD cents.");
  const match = await db.query(`insert into stripe_sandbox.cash as x
    (account_id,transaction_id,source_id,kind,currency,gross,fee,net,availability,available_at)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,to_timestamp($10))
    on conflict (account_id,transaction_id) do update
       set availability=case when x.availability='available' then 'available' else excluded.availability end
    where x.source_id is not distinct from excluded.source_id and x.kind=excluded.kind and x.currency=excluded.currency
      and x.gross=excluded.gross and x.fee=excluded.fee and x.net=excluded.net`,
  [account, transaction.id, providerId(transaction.source) ?? null, transaction.type, transaction.currency,
    transaction.amount, transaction.fee, transaction.net, transaction.status, transaction.available_on]);
  if (!match.rowCount) throw new Error("Stripe balance transaction changed its monetary fields.");
}

export async function syncCash(db: Client, stripe: Stripe, config: SandboxConfig, value: Linked, connected?: string) {
  const id = providerId(value);
  if (!id) return;
  const transaction = await stripe.balanceTransactions.retrieve(id, {}, connected ? { stripeAccount: connected } : undefined);
  await storeCash(db, connected ?? config.platform, transaction);
  return transaction;
}

export function verifyCompletedCheckout(session: Stripe.Checkout.Session, intent: Stripe.PaymentIntent, charge: Stripe.Charge, row: CheckoutRow) {
  assertTestObject(session);
  assertTestObject(intent);
  assertTestObject(charge);
  if (!session.id.startsWith("cs_test_") || (row.session_id && row.session_id !== session.id) ||
      session.metadata?.c2_attempt !== row.id || intent.metadata?.c2_attempt !== row.id || session.client_reference_id !== row.id ||
      session.status !== "complete" || session.payment_status !== "paid" || providerId(session.payment_intent) !== intent.id ||
      intent.status !== "succeeded" || providerId(intent.latest_charge) !== charge.id || providerId(charge.payment_intent) !== intent.id ||
      !charge.paid || !charge.captured || charge.payment_method_details?.type !== "card") {
    throw new Error("Payment is not a verified captured sandbox Checkout card charge.");
  }
  // Send unexpected cents or currency into Db review instead of silently discarding a genuine capture.
  if (session.amount_total !== charge.amount_captured || intent.amount_received !== charge.amount_captured ||
      session.currency !== charge.currency || intent.currency !== charge.currency) {
    throw new Error("Stripe objects disagree about captured cents or currency.");
  }
}

async function syncCapture(db: Client, stripe: Stripe, config: SandboxConfig, intentId: string, sessionHint?: string) {
  const intent = await stripe.paymentIntents.retrieve(intentId);
  assertTestObject(intent);
  const attempt = intent.metadata.c2_attempt;
  if (!attempt || !/^[0-9a-f-]{36}$/i.test(attempt)) return;
  const row = await one<CheckoutRow>(db, `${checkoutSelect} where c.id=$1`, [attempt]);
  const chargeId = providerId(intent.latest_charge);
  if (!row || !chargeId) throw new Error("Payment has no durable attempt or capture yet.");
  const knownSession = sessionHint ?? row.session_id ?? (await stripe.checkout.sessions.list({ payment_intent: intentId, limit: 2 })).data
    .find((item) => item.metadata?.c2_attempt === attempt)?.id;
  if (!knownSession) throw new Error("Waiting for the sandbox Checkout Session.");
  const [session, charge] = await Promise.all([stripe.checkout.sessions.retrieve(knownSession), stripe.charges.retrieve(chargeId)]);
  verifyCompletedCheckout(session, intent, charge, row);
  await atomic(db, async () => {
    const applied = await one<{ result: string }>(db, "select stripe_sandbox.apply_capture($1,$2,$3,$4,$5) as result",
      [attempt, intent.id, charge.id, charge.amount_captured, charge.currency]);
    if (!applied || ["conflict", "unmatched"].includes(applied.result)) throw new Error("Charge conflicts with a different checkout.");
    await db.query(`update stripe_sandbox.checkouts set session_id=coalesce(session_id,$2)
      where id=$1 and (session_id is null or session_id=$2)`, [attempt, session.id]);
  });
  await syncCharge(db, stripe, config, charge);
}

export async function syncCharge(db: Client, stripe: Stripe, config: SandboxConfig, charge: Stripe.Charge) {
  assertTestObject(charge);
  const known = await one<{ id: string }>(db, "select id from stripe_sandbox.charges where id=$1", [charge.id]);
  if (!known) return;
  const cash = await syncCash(db, stripe, config, charge.balance_transaction);
  if (cash && (cash.amount !== charge.amount_captured || providerId(cash.source) !== charge.id)) {
    throw new Error("Captured charge and balance transaction disagree.");
  }
  await db.query(`update stripe_sandbox.charges set balance_txn=coalesce(balance_txn,$2),
      external_refunded=greatest(external_refunded,$3) where id=$1`,
    [charge.id, cash?.id ?? null, charge.amount_refunded]);
  // Receipt persistence was added for hosted UI deployments. Keep the worker
  // compatible with an older local database until that additive migration is
  // applied; never make payment reconciliation fail just because the optional
  // presentation column is not there yet.
  const receiptColumn = await one<{ exists: boolean }>(db, `select exists(
    select 1 from information_schema.columns
    where table_schema='stripe_sandbox' and table_name='charges' and column_name='receipt_url'
  ) as exists`);
  if (receiptColumn?.exists) {
    await db.query("update stripe_sandbox.charges set receipt_url=coalesce(receipt_url,$2) where id=$1", [charge.id, charge.receipt_url ?? null]);
  }
}

export async function syncRefund(db: Client, stripe: Stripe, config: SandboxConfig, refund: Stripe.Refund) {
  const charge = providerId(refund.charge);
  if (!charge || !await one(db, "select 1 from stripe_sandbox.charges where id=$1", [charge])) return;
  const inspected = await stripe.charges.retrieve(charge);
  assertTestObject(inspected);
  const jobId = refund.metadata?.c2_job ?? null;
  if (jobId) {
    const expected = await one<Job>(db, "select * from stripe_sandbox.jobs where id=$1 and operation='refund'", [jobId]);
    if (!expected || expected.input.charge !== charge || expected.input.amount !== refund.amount) {
      throw new Error("Refund differs from the durable request.");
    }
  }
  for (const item of [refund.balance_transaction, refund.failure_balance_transaction]) await syncCash(db, stripe, config, item);
  await db.query(`insert into stripe_sandbox.refunds (id,charge_id,amount,status,job_id) values ($1,$2,$3,$4,$5)
    on conflict (id) do update set status=excluded.status
    where stripe_sandbox.refunds.amount=excluded.amount and stripe_sandbox.refunds.charge_id=excluded.charge_id`,
  [refund.id, charge, refund.amount, refund.status ?? "review", jobId]);
  await syncCharge(db, stripe, config, inspected);
}

async function syncDispute(db: Client, stripe: Stripe, config: SandboxConfig, dispute: Stripe.Dispute) {
  assertTestObject(dispute);
  const charge = providerId(dispute.charge);
  if (!charge || !await one(db, "select 1 from stripe_sandbox.charges where id=$1", [charge])) return;
  await atomic(db, async () => {
    for (const entry of dispute.balance_transactions) await storeCash(db, config.platform, entry);
    const result = await db.query(`insert into stripe_sandbox.disputes values ($1,$2,$3,$4,$5)
      on conflict(id) do update set status=excluded.status,reason=excluded.reason
      where stripe_sandbox.disputes.amount=excluded.amount and stripe_sandbox.disputes.charge_id=excluded.charge_id`,
    [dispute.id, charge, dispute.amount, dispute.status, dispute.reason]);
    if (!result.rowCount) throw new Error("Dispute allocation changed and needs review.");
  });
}

export async function syncTransfer(db: Client, stripe: Stripe, config: SandboxConfig, transfer: Stripe.Transfer) {
  assertTestObject(transfer);
  const jobId = transfer.metadata.c2_job;
  const row = jobId ? await one<{ account_id: string; amount: number; charge_id: string; provider_id: string | null }>(
    db, `select s.account_id,t.amount,t.charge_id,t.provider_id from stripe_sandbox.transfers t
    join stripe_sandbox.sellers s on s.business_id=t.business_id where t.job_id=$1`, [jobId],
  ) : undefined;
  if (!row) return;
  if (row.amount !== transfer.amount || transfer.currency !== "usd" || providerId(transfer.destination) !== row.account_id ||
      providerId(transfer.source_transaction) !== row.charge_id || (row.provider_id && row.provider_id !== transfer.id)) {
    throw new Error("Provider transfer differs from the authorized charge allocation.");
  }
  await db.query("update stripe_sandbox.transfers set provider_id=$2,reversed=greatest(reversed,$3) where job_id=$1",
    [jobId, transfer.id, transfer.amount_reversed]);
  await syncCash(db, stripe, config, transfer.balance_transaction);
  const payment = providerId(transfer.destination_payment);
  if (payment) {
    const connectedCharge = await stripe.charges.retrieve(payment, {}, { stripeAccount: row.account_id });
    assertTestObject(connectedCharge);
    const destination = await syncCash(db, stripe, config, connectedCharge.balance_transaction, row.account_id);
    if (destination?.status === "available" && destination.net >= row.amount - transfer.amount_reversed) {
      await db.query("update stripe_sandbox.transfers set connected_available=true where job_id=$1", [jobId]);
    }
  }
  if (transfer.amount_reversed > 0) {
    for await (const reversal of stripe.transfers.listReversals(transfer.id, { limit: 100 })) {
      await syncCash(db, stripe, config, reversal.balance_transaction);
      const destinationRefund = providerId(reversal.destination_payment_refund);
      if (destinationRefund) {
        const refund = await stripe.refunds.retrieve(destinationRefund, {}, { stripeAccount: row.account_id });
        await syncCash(db, stripe, config, refund.balance_transaction, row.account_id);
      }
    }
  }
}

export async function syncPayout(db: Client, stripe: Stripe, config: SandboxConfig, payout: Stripe.Payout, account: string) {
  assertTestObject(payout);
  const job = payout.metadata?.c2_job;
  const row = job ? await one<{ gross: number; net: number; account_id: string; method: string; provider_id: string | null }>(db,
    `select p.gross,p.net,p.method,p.provider_id,s.account_id from stripe_sandbox.payouts p
    join stripe_sandbox.sellers s on s.business_id=p.business_id where p.job_id=$1`, [job]) : undefined;
  if (!row) return;
  if (row.account_id !== account || row.net !== payout.amount || row.method !== payout.method || payout.currency !== "usd" ||
      (row.provider_id && row.provider_id !== payout.id)) throw new Error("Provider payout differs from the consented allocation.");
  await atomic(db, async () => {
    const debit = await syncCash(db, stripe, config, payout.balance_transaction, account);
    const returned = await syncCash(db, stripe, config, payout.failure_balance_transaction, account);
    let status = payout.status;
    const expectedFee = row.gross - row.net;
    if ((payout.application_fee_amount !== null && payout.application_fee_amount !== expectedFee) ||
        (status === "paid" && (payout.application_fee_amount ?? 0) !== expectedFee)) {
      status = "review";
      await db.query("update stripe_sandbox.sellers set paused_reason='Provider payout fee differs from the disclosed sandbox fee.' where account_id=$1", [account]);
    }
    const appFeeId = providerId(payout.application_fee);
    if (appFeeId) {
      const appFee = await stripe.applicationFees.retrieve(appFeeId);
      assertTestObject(appFee);
      await syncCash(db, stripe, config, appFee.balance_transaction);
    }
    if (status === "failed" || status === "canceled") {
      // An apparent bank failure cannot release the original lots until the actual funds return.
      if (debit && (!returned || returned.status !== "available" || returned.net < row.gross)) status = "review";
      await db.query("update stripe_sandbox.sellers set paused_reason='Payout failure or bank return requires sandbox review.' where account_id=$1", [account]);
    }
    await db.query("update stripe_sandbox.payouts set provider_id=$2,status=$3,arrival_at=to_timestamp($4) where job_id=$1",
      [job, payout.id, status, payout.arrival_date]);
  });
}

export async function handleInbox(db: Client, stripe: Stripe, config: SandboxConfig, event: Inbox) {
  switch (event.kind) {
    case "checkout.session.completed": {
      const session = await stripe.checkout.sessions.retrieve(event.object_id);
      assertTestObject(session);
      const intent = providerId(session.payment_intent);
      if (intent) await syncCapture(db, stripe, config, intent, session.id);
      return;
    }
    case "checkout.session.expired": {
      const session = await stripe.checkout.sessions.retrieve(event.object_id);
      assertTestObject(session);
      const attempt = session.metadata?.c2_attempt;
      if (session.status === "expired" && session.id.startsWith("cs_test_") && attempt &&
          session.client_reference_id === attempt && /^[0-9a-f-]{36}$/i.test(attempt)) {
        await db.query(`update stripe_sandbox.checkouts c set status='expired',session_id=coalesce(c.session_id,$2)
          from stripe_sandbox.snapshots s where c.id=$1 and c.snapshot_id=s.id
          and (c.session_id is null or c.session_id=$2) and c.amount=$3 and s.currency=$4
          and c.status in ('creating','open')`, [attempt, session.id, session.amount_total, session.currency]);
      }
      return;
    }
    case "payment_intent.succeeded":
      return syncCapture(db, stripe, config, event.object_id);
    case "payment_intent.payment_failed":
      // Checkout can retry a card. The confirmed session expiration closes the attempt.
      return;
    case "charge.refunded":
      return syncCharge(db, stripe, config, await stripe.charges.retrieve(event.object_id));
    case "refund.created": case "refund.updated": case "refund.failed":
      return syncRefund(db, stripe, config, await stripe.refunds.retrieve(event.object_id));
    case "charge.dispute.created": case "charge.dispute.updated": case "charge.dispute.closed":
    case "charge.dispute.funds_withdrawn": case "charge.dispute.funds_reinstated":
      return syncDispute(db, stripe, config, await stripe.disputes.retrieve(event.object_id));
    case "transfer.created": case "transfer.updated": case "transfer.reversed":
      return syncTransfer(db, stripe, config, await stripe.transfers.retrieve(event.object_id));
    case "payout.created": case "payout.updated": case "payout.paid": case "payout.failed": case "payout.canceled":
      if (event.account_id !== config.platform) {
        return syncPayout(db, stripe, config, await stripe.payouts.retrieve(event.object_id, {}, { stripeAccount: event.account_id }), event.account_id);
      }
  }
}
