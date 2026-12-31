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

export async function syncCapture(db: Client, stripe: Stripe, config: SandboxConfig, intentId: string, sessionHint?: string, merchant?: string) {
  const scope = merchant ? { stripeAccount: merchant } : undefined;
  const intent = await stripe.paymentIntents.retrieve(intentId, {}, scope);
  assertTestObject(intent);
  const attempt = intent.metadata.c2_attempt;
  if (!attempt || !/^[0-9a-f-]{36}$/i.test(attempt)) return;
  const row = await one<CheckoutRow>(db, `${checkoutSelect} where c.id=$1`, [attempt]);
  const chargeId = providerId(intent.latest_charge);
  if (!row || !chargeId || (row.merchant_account_id ?? undefined) !== merchant) throw new Error("Payment has no durable attempt or capture yet.");
  const knownSession = sessionHint ?? row.session_id ?? (await stripe.checkout.sessions.list({ payment_intent: intentId, limit: 2 }, scope)).data
    .find((item) => item.metadata?.c2_attempt === attempt)?.id;
  if (!knownSession) throw new Error("Waiting for the sandbox Checkout Session.");
  const [session, charge] = await Promise.all([stripe.checkout.sessions.retrieve(knownSession, {}, scope), stripe.charges.retrieve(chargeId, {}, scope)]);
  verifyCompletedCheckout(session, intent, charge, row);
  if (merchant) {
    const expectedFee = row.phase === "deposit" && !row.reward_settlement_id ? row.protection : 0;
    if (row.reward_settlement_id && (intent.metadata.reward_settlement!==row.reward_settlement_id || session.metadata?.reward_settlement!==row.reward_settlement_id)) throw new Error("Reward settlement identity disagrees.");
    if ((intent.application_fee_amount ?? 0) !== expectedFee ||
        (charge.application_fee_amount != null && charge.application_fee_amount !== expectedFee) ||
        charge.transfer || charge.transfer_data || intent.transfer_data) {
      throw new Error("The sandbox merchant charge has an unexpected fee or transfer.");
    }
  }
  await atomic(db, async () => {
    const applied = await one<{ result: string }>(db,
      "select stripe_sandbox.apply_owned_capture($1,$2,$3,$4,$5,$6) as result",
      [attempt, intent.id, charge.id, charge.amount_captured, charge.currency, merchant ?? null]);
    if (!applied || ["conflict", "unmatched"].includes(applied.result)) throw new Error("Charge conflicts with a different checkout.");
    await db.query(`update stripe_sandbox.checkouts set session_id=coalesce(session_id,$2)
      where id=$1 and (session_id is null or session_id=$2)`, [attempt, session.id]);
  });
  await syncCharge(db, stripe, config, charge, merchant);
  const applicationFeeId = providerId(charge.application_fee);
  if (merchant && row.phase === "deposit" && applicationFeeId) {
    await syncApplicationFee(db, stripe, config, applicationFeeId);
  }
}

async function syncApplicationFee(db: Client, stripe: Stripe, config: SandboxConfig, id: string) {
  const fee = await stripe.applicationFees.retrieve(id);
  assertTestObject(fee);
  const merchant = providerId(fee.account);
  if (!merchant || !await one(db, "select 1 from stripe_sandbox.merchant_accounts where account_id=$1", [merchant])) return;
  const chargeId = fee.fee_source?.charge ?? providerId(fee.charge);
  const charge = await one<{ merchant_account_id: string; phase: string }>(db, `
    select r.merchant_account_id,c.phase from stripe_sandbox.charges c
    join stripe_sandbox.payment_routes r on r.booking_id=c.booking_id where c.id=$1`, [chargeId]);
  if (!charge) {
    const group = await one<{ merchant_account_id: string; cents: number }>(db, `select q.merchant_account_id,
        (select coalesce(sum(l.booking_fee_cents),0)::int from group_pay.checkout_lines l where l.checkout_id=k.id) as cents
      from group_pay.charges c join group_pay.checkouts k on k.id=c.checkout_id
      join group_ops.quotes q on q.id=k.quote_id where c.id=$1`, [chargeId]);
    if (!group) throw new Error("The fee is awaiting the connected charge.");
    if (fee.currency !== "usd" || fee.originating_transaction || group.merchant_account_id !== merchant ||
        group.cents !== fee.amount || group.cents <= 0) throw new Error("Unexpected group application fee.");
    const cash = await syncCash(db, stripe, config, fee.balance_transaction);
    if (!cash || cash.amount !== fee.amount || providerId(cash.source) !== fee.id) throw new Error("Group fee cash is awaiting reconciliation.");
    const saved = await db.query(`insert into group_pay.application_fees as f(id,charge_id,owner_account_id,cents,refunded_cents)
      values($1,$2,$3,$4,$5) on conflict (id) do update set refunded_cents=greatest(f.refunded_cents,excluded.refunded_cents)
      where f.charge_id=excluded.charge_id and f.owner_account_id=excluded.owner_account_id and f.cents=excluded.cents`,
    [fee.id,chargeId,merchant,fee.amount,fee.amount_refunded]);
    if (!saved.rowCount) throw new Error("Conflicting group application fee.");
    if (fee.amount_refunded > 0) {
      for await (const refund of stripe.applicationFees.listRefunds(fee.id, { limit: 100 })) {
        await syncCash(db, stripe, config, refund.balance_transaction);
      }
    }
    return;
  }
  if (charge.merchant_account_id !== merchant || charge.phase !== "deposit" ||
      fee.currency !== "usd" || fee.amount !== 299 || fee.originating_transaction) {
    throw new Error("Unexpected platform application fee.");
  }
  const cash = await syncCash(db, stripe, config, fee.balance_transaction);
  if (cash && (cash.amount !== fee.amount || providerId(cash.source) !== fee.id)) {
    throw new Error("Application fee and received platform funds disagree.");
  }
  const result = await db.query(`insert into stripe_sandbox.application_fees as f
    (id,charge_id,merchant_account_id,cents,balance_txn,refunded_cents)
    values($1,$2,$3,$4,$5,$6) on conflict (id) do update
      set balance_txn=coalesce(f.balance_txn,excluded.balance_txn),refunded_cents=greatest(f.refunded_cents,excluded.refunded_cents)
    where f.charge_id=excluded.charge_id and f.cents=excluded.cents and f.merchant_account_id=excluded.merchant_account_id
      and (f.balance_txn is null or excluded.balance_txn is null or f.balance_txn=excluded.balance_txn)`,
  [fee.id, chargeId, merchant, fee.amount, cash?.id ?? null, fee.amount_refunded]);
  if (!result.rowCount) throw new Error("Conflicting application fee.");
  if (!cash) throw new Error("Application fee awaiting the platform balance transaction.");
  if (fee.amount_refunded > 0) {
    for await (const refund of stripe.applicationFees.listRefunds(fee.id, { limit: 100 })) {
      await syncCash(db, stripe, config, refund.balance_transaction);
    }
  }
}

export async function syncCharge(db: Client, stripe: Stripe, config: SandboxConfig, charge: Stripe.Charge, merchant?: string) {
  assertTestObject(charge);
  const known = await one<{ phase: string; rewarded: boolean }>(db, `select c.phase,exists(select from platform_ops.reward_settlements d where d.checkout_id=c.checkout_id) as rewarded from stripe_sandbox.charges c
    join stripe_sandbox.payment_routes r on r.booking_id=c.booking_id
    where c.id=$1 and r.merchant_account_id is not distinct from $2`, [charge.id, merchant ?? null]);
  if (!known) return;
  const cash = await syncCash(db, stripe, config, charge.balance_transaction, merchant);
  if (cash && (cash.amount !== charge.amount_captured || providerId(cash.source) !== charge.id)) {
    throw new Error("Captured charge and balance transaction disagree.");
  }
  if (cash && merchant) {
    const expectedFee = known.phase === "deposit" && !known.rewarded ? 299 : 0;
    const applicationFee = cash.fee_details?.filter(detail => detail.type === "application_fee")
      .reduce((total, detail) => total + detail.amount, 0);
    if (cash.fee < expectedFee || (applicationFee !== undefined && applicationFee !== expectedFee)) {
      throw new Error("Merchant settlement does not reconcile the expected booking fee.");
    }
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

export async function syncRefund(db: Client, stripe: Stripe, config: SandboxConfig, refund: Stripe.Refund, merchant?: string) {
  const charge = providerId(refund.charge);
  if (!charge || !await one(db, `select 1 from stripe_sandbox.charges c
    join stripe_sandbox.payment_routes r on r.booking_id=c.booking_id
    where c.id=$1 and r.merchant_account_id is not distinct from $2`, [charge, merchant ?? null])) return;
  const inspected = await stripe.charges.retrieve(charge, {}, merchant ? { stripeAccount: merchant } : undefined);
  assertTestObject(inspected);
  if (inspected.id !== charge || refund.currency !== inspected.currency) throw new Error("Refund ownership or currency disagrees.");
  const jobId = refund.metadata?.c2_job ?? null;
  if (jobId) {
    const expected = await one<Job>(db, "select * from stripe_sandbox.jobs where id=$1 and operation='refund'", [jobId]);
    if (!expected || expected.input.charge !== charge || expected.input.amount !== refund.amount) {
      throw new Error("Refund differs from the durable request.");
    }
  }
  for (const item of [refund.balance_transaction, refund.failure_balance_transaction]) await syncCash(db, stripe, config, item, merchant);
  const result = await db.query(`insert into stripe_sandbox.refunds (id,charge_id,amount,status,job_id) values ($1,$2,$3,$4,$5)
    on conflict (id) do update set status=excluded.status
    where stripe_sandbox.refunds.amount=excluded.amount and stripe_sandbox.refunds.charge_id=excluded.charge_id
      and stripe_sandbox.refunds.job_id is not distinct from excluded.job_id`,
  [refund.id, charge, refund.amount, refund.status ?? "review", jobId]);
  if (!result.rowCount) throw new Error("Conflicting refund references.");
  await syncCharge(db, stripe, config, inspected, merchant);
}

async function syncDispute(db: Client, config: SandboxConfig, dispute: Stripe.Dispute, merchant?: string) {
  assertTestObject(dispute);
  const charge = providerId(dispute.charge);
  if (!charge || !await one(db, `select 1 from stripe_sandbox.charges c
    join stripe_sandbox.payment_routes r on r.booking_id=c.booking_id
    where c.id=$1 and r.merchant_account_id is not distinct from $2`, [charge, merchant ?? null])) return;
  await atomic(db, async () => {
    for (const entry of dispute.balance_transactions) await storeCash(db, merchant ?? config.platform, entry);
    const result = await db.query(`insert into stripe_sandbox.disputes(id,charge_id,amount,status,reason,response_due_at)
      values ($1,$2,$3,$4,$5,to_timestamp($6))
      on conflict(id) do update set status=excluded.status,reason=excluded.reason,response_due_at=excluded.response_due_at
      where stripe_sandbox.disputes.amount=excluded.amount and stripe_sandbox.disputes.charge_id=excluded.charge_id`,
    [dispute.id, charge, dispute.amount, dispute.status, dispute.reason, dispute.evidence_details?.due_by || null]);
    if (!result.rowCount) throw new Error("Dispute allocation changed and needs review.");
  });
}

async function syncRadarWarning(db: Client, stripe: Stripe, config: SandboxConfig, id: string, merchant?: string) {
  const scope = merchant ? { stripeAccount: merchant } : undefined;
  const warning = await stripe.radar.earlyFraudWarnings.retrieve(id, {}, scope);
  assertTestObject(warning);
  const charge = providerId(warning.charge);
  if (!charge) throw new Error("Radar warning has no charge.");
  const saved = await db.query(`insert into stripe_sandbox.radar_warnings as w
    (id,owner_account_id,charge_id,fraud_type,actionable,occurred_at)
    select $1,$2,c.id,$3,$4,to_timestamp($5) from stripe_sandbox.charges c
    join stripe_sandbox.payment_routes r on r.booking_id=c.booking_id
    where c.id=$6 and r.merchant_account_id is not distinct from $7
    on conflict (id) do update set actionable=excluded.actionable
    where w.owner_account_id=excluded.owner_account_id and w.charge_id=excluded.charge_id and w.fraud_type=excluded.fraud_type`,
  [warning.id, merchant ?? config.platform, warning.fraud_type, warning.actionable, warning.created, charge, merchant ?? null]);
  if (saved.rowCount) return;
  const intentId = providerId(warning.payment_intent);
  if (intentId) {
    const intent = await stripe.paymentIntents.retrieve(intentId, {}, scope);
    assertTestObject(intent);
    if (intent.metadata?.c2_attempt) throw new Error("Radar warning is awaiting its original charge.");
  }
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
  const merchant = event.account_id !== config.platform && await one(db,
    "select 1 from stripe_sandbox.merchant_accounts where account_id=$1", [event.account_id]) ? event.account_id : undefined;
  const scope = merchant ? { stripeAccount: merchant } : undefined;
  switch (event.kind) {
    case "application_fee.created": case "application_fee.refunded":
      if (event.account_id === config.platform) return syncApplicationFee(db, stripe, config, event.object_id);
      return;
    case "checkout.session.completed": {
      const session = await stripe.checkout.sessions.retrieve(event.object_id, {}, scope);
      assertTestObject(session);
      const intent = providerId(session.payment_intent);
      if (intent) await syncCapture(db, stripe, config, intent, session.id, merchant);
      return;
    }
    case "checkout.session.expired": {
      const session = await stripe.checkout.sessions.retrieve(event.object_id, {}, scope);
      assertTestObject(session);
      if (session.status === "expired") await db.query(
        `update stripe_sandbox.checkouts c set status='expired' from stripe_sandbox.snapshots s
        join stripe_sandbox.payment_routes r on r.booking_id=s.booking_id where c.snapshot_id=s.id
        and c.session_id=$1 and r.merchant_account_id is not distinct from $2 and c.status in ('creating','open')`,
        [session.id, merchant ?? null],
      );
      return;
    }
    case "payment_intent.succeeded":
      return syncCapture(db, stripe, config, event.object_id, undefined, merchant);
    case "payment_intent.payment_failed":
      // Checkout can retry a card. The confirmed session expiration closes the attempt.
      return;
    case "charge.refunded":
      return syncCharge(db, stripe, config, await stripe.charges.retrieve(event.object_id, {}, scope), merchant);
    case "refund.created": case "refund.updated": case "refund.failed":
      return syncRefund(db, stripe, config, await stripe.refunds.retrieve(event.object_id, {}, scope), merchant);
    case "charge.dispute.created": case "charge.dispute.updated": case "charge.dispute.closed":
    case "charge.dispute.funds_withdrawn": case "charge.dispute.funds_reinstated":
      return syncDispute(db, config, await stripe.disputes.retrieve(event.object_id, {}, scope), merchant);
    case "radar.early_fraud_warning.created": case "radar.early_fraud_warning.updated":
      return syncRadarWarning(db, stripe, config, event.object_id, merchant);
    case "transfer.created": case "transfer.updated": case "transfer.reversed":
      return syncTransfer(db, stripe, config, await stripe.transfers.retrieve(event.object_id));
    case "payout.created": case "payout.updated": case "payout.paid": case "payout.failed": case "payout.canceled":
      if (merchant) {
        const payout = await stripe.payouts.retrieve(event.object_id, {}, scope);
        assertTestObject(payout);
        await syncCash(db, stripe, config, payout.balance_transaction, merchant);
        await syncCash(db, stripe, config, payout.failure_balance_transaction, merchant);
        return;
      }
      if (event.account_id !== config.platform) {
        return syncPayout(db, stripe, config, await stripe.payouts.retrieve(event.object_id, {}, { stripeAccount: event.account_id }), event.account_id);
      }
  }
}
