import type { Client } from "pg";
import type Stripe from "stripe";
import { percentageCents } from "../payments/model.ts";
import { assertSandboxPlatform, assertTestObject, type SandboxConfig } from "./config.ts";
import { standardPayout, validatePayoutDispatch } from "./payouts.ts";
import {
  handleInbox, providerId, syncCash, syncCharge, syncPayout, syncRefund, syncTransfer,
} from "./provider-sync.ts";
import { atomic, one, refundRetry, safeProviderFailure, type Inbox, type Job } from "./store.ts";
import { syncGroupEvent } from "./group-sync.ts";
import { expireGroupSessions, refreshGroupFunds, refundLateGroupCaptures, releaseCompletedGroupGuests } from "./group-release.ts";
import {settleSandboxReward,reconcileRewardUnwind} from './reward-settlement.ts';

export function releaseAmounts(service: number, gross: number, processing: number, uncollectedCommission: number) {
  if (![service, gross, processing, uncollectedCommission].every(Number.isSafeInteger) ||
      gross <= 0 || service < 0 || service > gross || processing < 0 || processing > gross || uncollectedCommission < 0) {
    throw new Error("Invalid frozen service allocation.");
  }
  const serviceProcessing = Number((BigInt(processing) * BigInt(service) * 2n + BigInt(gross)) / (BigInt(gross) * 2n));
  const commission = Math.min(service - serviceProcessing, uncollectedCommission);
  return { amount: service - serviceProcessing - commission, serviceProcessing, commission };
}

export function safeIdempotencyWindow(startedAt: Date | null, now = Date.now()) {
  return startedAt === null || now - startedAt.getTime() < 20 * 60 * 60 * 1000;
}

async function queue(db: Client, operation: Job["operation"], key: string, input: Job["input"]) {
  const row = await one<{ id: string }>(db, `insert into stripe_sandbox.jobs(operation,operation_key,input)
    values ($1,$2,$3) on conflict (operation_key) do nothing returning id`, [operation, key, input]);
  return row?.id;
}

export async function queueCheckoutExpiryAndRefunds(db: Client, onlyBooking?: string) {
  await db.query(`update stripe_sandbox.checkouts c set status='expired'
    from stripe_sandbox.snapshots s where s.id=c.snapshot_id and ($1::uuid is null or s.booking_id=$1)
      and c.phase='balance' and c.invoice_revision is not null and c.status='creating' and c.session_id is null
      and c.expires_at<now()-interval '2 minutes'`, [onlyBooking ?? null]);
  await db.query(`insert into stripe_sandbox.jobs (operation,operation_key,input)
    select 'expire','expire:'||c.session_id,jsonb_build_object('session',c.session_id)
    from stripe_sandbox.checkouts c join stripe_sandbox.snapshots s on s.id=c.snapshot_id
    join stripe_sandbox.booking_status b on b.id=s.booking_id
    where ($1::uuid is null or s.booking_id=$1) and c.session_id is not null and c.status in ('creating','open')
      and (c.expires_at<=now() or stripe_sandbox.invoice_checkout_obsolete(c.id) or b.status in ('declined','expired','cancelled_customer','cancelled_professional','no_show'))
    on conflict (operation_key) do nothing`, [onlyBooking ?? null]);
  await db.query(`insert into stripe_sandbox.jobs(operation,operation_key,input)
    select 'refund','refund:'||c.id,jsonb_build_object('charge',c.id,'amount',c.gross-c.external_refunded,'reason','sandbox_booking_cancelled')
    from stripe_sandbox.charges c join stripe_sandbox.booking_status b on b.id=c.booking_id
    join stripe_sandbox.payment_routes route on route.booking_id=c.booking_id and route.merchant_account_id is null
    where ($1::uuid is null or c.booking_id=$1) and c.disposition='accepted' and c.external_refunded<c.gross
      and b.status in ('cancelled_customer','cancelled_professional','no_show')
      and not trust_ops.financial_hold(c.booking_id)
      and not exists(select from stripe_sandbox.disputes d where d.charge_id=c.id and d.status not in ('won','warning_closed'))
      and not exists(select from stripe_sandbox.refunds f where f.charge_id=c.id and f.status not in ('failed','canceled','succeeded'))
    on conflict (operation_key) do nothing`, [onlyBooking ?? null]);
}

type Release = {
  id: string; booking_id: string; phase: string; gross: number; currency: string;
  net: number; fee: number; business_id: string; customer_id: string; labor: number; materials: number;
  deposit: number; account_id: string; commission_policy: string; settled_final: boolean;
};

export function releaseCommission(row: Pick<Release, "phase" | "commission_policy" | "settled_final" | "labor" | "materials" | "deposit">, remaining: number) {
  return row.commission_policy === "final_balance_first" && row.phase === "deposit" &&
    row.labor + row.materials > row.deposit && !row.settled_final ? 0 : remaining;
}

export async function queueTransfers(db: Client, onlyBooking?: string) {
  const { rows } = await db.query<Release>(`select c.id,c.booking_id,c.phase,c.gross,c.currency,x.net::integer,x.fee::integer,
      s.business_id,s.customer_id,s.labor,s.materials,s.deposit,s.commission_policy,seller.account_id,
      exists(select from stripe_sandbox.charges final join stripe_sandbox.cash settled on settled.transaction_id=final.balance_txn
        where final.booking_id=c.booking_id and final.phase='balance' and final.disposition='accepted'
          and final.external_refunded=0 and settled.availability='available' and settled.source_id=final.id) as settled_final
    from stripe_sandbox.charges c join stripe_sandbox.checkouts ck on ck.id=c.checkout_id
    join stripe_sandbox.snapshots s on s.id=ck.snapshot_id
    join stripe_sandbox.payment_routes route on route.booking_id=c.booking_id and route.architecture='legacy_v1'
    join stripe_sandbox.sellers seller on seller.business_id=s.business_id and seller.account_id=route.legacy_recipient_id
    join stripe_sandbox.booking_status b on b.id=c.booking_id
    join stripe_sandbox.cash x on x.transaction_id=c.balance_txn and x.source_id=c.id and x.currency=c.currency
    where ($1::uuid is null or c.booking_id=$1::uuid) and b.status='completed' and c.disposition='accepted' and c.external_refunded=0 and x.availability='available'
      and seller.active and seller.paused_reason is null
      and not trust_ops.financial_hold(c.booking_id)
      and not exists(select from stripe_sandbox.charges other join stripe_sandbox.disputes d on d.charge_id=other.id
        where other.booking_id=c.booking_id and d.status not in ('won','warning_closed'))
      and not exists(select from stripe_sandbox.jobs j where j.operation='refund' and j.input->>'charge'=c.id)
      and not exists(select from stripe_sandbox.transfers t where t.charge_id=c.id)
    order by (s.commission_policy='final_balance_first' and c.phase='balance') desc,c.recorded_at,c.id limit 100`, [onlyBooking ?? null]);
  for (const row of rows) {
    await atomic(db, async () => {
      await db.query("select trust_ops.money_lock($1)", [row.booking_id]);
      if (await one(db, "select 1 where trust_ops.financial_hold($1)", [row.booking_id])) return;
      // The worker holds the run lock across release planning. The unique key
      // also protects acquisition assessment against another writer.
      const eligible = await one<{ eligible: boolean }>(db, "select stripe_sandbox.first_acquisition($1) and not trust_ops.exclude_commission($1) as eligible", [row.booking_id]);
      if (eligible?.eligible) {
        const commission = Math.min(4000, percentageCents(row.labor, 1500));
        if (commission) await db.query("insert into stripe_sandbox.acquisitions values($1,$2,$3,$4) on conflict do nothing",
          [row.business_id, row.customer_id, row.booking_id, commission]);
      }
      const remaining = await one<{ amount: number }>(db, `select greatest(a.assessed-coalesce(sum(t.commission),0),0)::integer as amount
        from stripe_sandbox.acquisitions a left join stripe_sandbox.charges c on c.booking_id=a.booking_id
        left join stripe_sandbox.transfers t on t.charge_id=c.id where a.booking_id=$1 group by a.assessed`, [row.booking_id]);
      const service = row.phase === "deposit" ? row.deposit : row.labor + row.materials - row.deposit;
      const split = releaseAmounts(service, row.gross, row.fee, eligible?.eligible ? releaseCommission(row, remaining?.amount ?? 0) : 0);
      if (split.amount > row.net) throw new Error("The source charge cannot fund the gross release.");
      const id = await queue(db, "transfer", `transfer:${row.id}`, { charge: row.id, account: row.account_id, amount: split.amount });
      if (!id) return;
      await db.query(`insert into stripe_sandbox.transfers(job_id,charge_id,business_id,amount,commission,service_processing)
        values($1,$2,$3,$4,$5,$6)`, [id, row.id, row.business_id, split.amount, split.commission, split.serviceProcessing]);
      if (!split.amount) await db.query("update stripe_sandbox.jobs set status='submitted' where id=$1", [id]);
    });
  }
}

export async function queueReversals(db: Client, onlyBooking?: string) {
  const { rows } = await db.query<{ provider_id: string; charge_id: string; amount: number; business_id: string }>(`
    select t.provider_id,t.charge_id,t.business_id,
      least(t.amount-t.reversed-coalesce((select sum(a.cents) from stripe_sandbox.payout_allocations a
        join stripe_sandbox.payouts p on p.job_id=a.payout_job where a.transfer_job=t.job_id and p.status not in ('failed','canceled')),0),
        c.external_refunded+coalesce((select sum(d.amount) from stripe_sandbox.disputes d where d.charge_id=c.id and d.status='lost'),0)-t.reversed)::integer as amount
    from stripe_sandbox.transfers t join stripe_sandbox.charges c on c.id=t.charge_id
    where ($1::uuid is null or c.booking_id=$1) and t.provider_id is not null and not trust_ops.financial_hold(c.booking_id)
      and not exists(select from stripe_sandbox.jobs j where j.operation='reversal'
        and j.input->>'transfer'=t.provider_id and j.status in ('queued','review'))
      and (c.external_refunded=c.gross or exists(
      select from stripe_sandbox.disputes d where d.charge_id=c.id and d.status='lost' and d.amount=c.gross))`, [onlyBooking ?? null]);
  for (const row of rows) {
    if (row.amount > 0) {
      const current = await one<{ reversed: number }>(db, "select reversed from stripe_sandbox.transfers where provider_id=$1", [row.provider_id]);
      await queue(db, "reversal", `reverse:${row.provider_id}:${current?.reversed}`, { transfer: row.provider_id, charge: row.charge_id, amount: row.amount });
    }
  }
}

async function refreshPendingCash(db: Client, stripe: Stripe, config: SandboxConfig) {
  const { rows } = await db.query<{ id: string; merchant_account_id: string | null }>(`
    select c.id,r.merchant_account_id from stripe_sandbox.charges c
    join stripe_sandbox.payment_routes r on r.booking_id=c.booking_id where c.balance_txn is null or not exists(select from stripe_sandbox.cash x
      where x.transaction_id=c.balance_txn and x.account_id=coalesce(r.merchant_account_id,$1) and x.availability='available')
    order by c.recorded_at limit 100`, [config.platform]);
  for (const { id, merchant_account_id: merchant } of rows) {
    try {
      const charge = await stripe.charges.retrieve(id, {}, merchant ? { stripeAccount: merchant } : undefined);
      await syncCharge(db, stripe, config, charge, merchant ?? undefined);
    } catch (error) {
      console.warn("Stripe sandbox charge reconciliation deferred", safeProviderFailure(error));
    }
  }
  const awaiting = await db.query<{ provider_id: string }>(`select provider_id from stripe_sandbox.transfers
    where provider_id is not null and not connected_available order by job_id limit 100`);
  for (const item of awaiting.rows) {
    try {
      await syncTransfer(db, stripe, config, await stripe.transfers.retrieve(item.provider_id));
    } catch (error) {
      console.warn("Stripe sandbox transfer reconciliation deferred", safeProviderFailure(error));
    }
  }
  const payouts = await db.query<{ provider_id: string; account_id: string }>(`select p.provider_id,s.account_id
    from stripe_sandbox.payouts p join stripe_sandbox.sellers s on s.business_id=p.business_id
    where p.provider_id is not null and p.status in ('pending','in_transit') order by p.created_at limit 100`);
  for (const item of payouts.rows) {
    try {
      const payout = await stripe.payouts.retrieve(item.provider_id, {}, { stripeAccount: item.account_id });
      await syncPayout(db, stripe, config, payout, item.account_id);
    } catch (error) {
      console.warn("Stripe sandbox payout reconciliation deferred", safeProviderFailure(error));
    }
  }
}

function required(value: string | undefined) {
  if (!value) throw new Error("The durable job lacks its provider reference.");
  return value;
}

export async function dispatchSandboxJob(db: Client, stripe: Stripe, config: SandboxConfig, job: Job) {
  const locks = await db.query<{ id: string }>(`select distinct c.booking_id as id from stripe_sandbox.charges c
    where c.id=$1 or exists(select from stripe_sandbox.transfers t join stripe_sandbox.payout_allocations a on a.transfer_job=t.job_id
      where t.charge_id=c.id and a.payout_job=$2) order by id`, [job.input.charge ?? null, job.id]);
  const acquired: string[] = [];
  try {
    for (const row of locks.rows) {
      await db.query("select pg_advisory_lock(hashtextextended($1::uuid::text,921043))", [row.id]);
      acquired.push(row.id);
    }
    for (const id of acquired) {
      if (job.input.reason !== "human_case_refund" && job.input.reason !== "policy_cancellation_refund" &&
          job.input.reason !== "late_or_duplicate_capture" &&
          await one(db, "select 1 where trust_ops.financial_hold($1)", [id])) {
        throw Object.assign(new Error("A booking case is under human review."), { type: "SandboxReviewPending" });
      }
    }
    return await sendSandboxJob(db, stripe, config, job);
  } finally {
    for (const id of acquired.reverse()) await db.query("select pg_advisory_unlock(hashtextextended($1::uuid::text,921043))", [id]);
  }
}

async function sendSandboxJob(db: Client, stripe: Stripe, config: SandboxConfig, job: Job) {
  const stripeOptions = { idempotencyKey: `sandbox-job:${job.id}` };
  switch (job.operation) {
    case "expire": {
      const id = required(job.input.session);
      const route = await one<{ merchant_account_id: string | null }>(db, `select r.merchant_account_id
        from stripe_sandbox.checkouts c join stripe_sandbox.snapshots s on s.id=c.snapshot_id
        join stripe_sandbox.payment_routes r on r.booking_id=s.booking_id where c.session_id=$1`, [id]);
      if (!route) throw new Error("No owner for checkout expiration.");
      const scope = route.merchant_account_id ? { stripeAccount: route.merchant_account_id } : undefined;
      const session = await stripe.checkout.sessions.retrieve(id, {}, scope);
      assertTestObject(session);
      if (session.status === "open") assertTestObject(await stripe.checkout.sessions.expire(id, {}, { ...stripeOptions, ...scope }));
      if (session.status === "open" || session.status === "expired") await db.query(
        "update stripe_sandbox.checkouts set status='expired' where session_id=$1 and status in ('creating','open')", [id],
      );
      return id;
    }
    case "refund": {
      const id = required(job.input.charge);
      const direct = await one<{ merchant_account_id: string; phase: string; gross: number }>(db, `
        select r.merchant_account_id,c.phase,c.gross from stripe_sandbox.charges c join stripe_sandbox.payment_routes r
        on r.booking_id=c.booking_id where c.id=$1 and r.architecture='direct_v1'`, [id]);
      if (direct) return dispatchMerchantRefund(db, stripe, config, job, id, direct, stripeOptions);
      if (!safeIdempotencyWindow(job.started_at)) throw new Error("Provider idempotency window requires reconciliation");
      const charge = await stripe.charges.retrieve(id);
      assertTestObject(charge);
      if (!job.input.amount || charge.disputed) throw new Error("Refund requires funds and no active dispute.");
      // Reuse the provider key even when a previous request changed the charge's
      // refunded balance before its response was recorded.
      if (!job.started_at && charge.amount_refunded + job.input.amount > charge.amount_captured) {
        throw new Error("Refund would exceed the latest captured balance.");
      }
      const refund = await stripe.refunds.create({ charge: charge.id, amount: job.input.amount,
        reason: "requested_by_customer", metadata: { c2_job: job.id } }, stripeOptions);
      await syncRefund(db, stripe, config, refund);
      return refund.id;
    }
    case "transfer": {
      const charge = await stripe.charges.retrieve(required(job.input.charge));
      assertTestObject(charge);
      const cash = await syncCash(db, stripe, config, charge.balance_transaction);
      const account = required(job.input.account);
      const seller = await one(db, `select 1 from stripe_sandbox.sellers s
        join stripe_sandbox.payment_routes r on r.legacy_recipient_id=s.account_id and r.business_id=s.business_id
        join stripe_sandbox.charges c on c.booking_id=r.booking_id
        where s.account_id=$1 and c.id=$2 and r.architecture='legacy_v1' and s.active and s.paused_reason is null`, [account, charge.id]);
      if (!seller || !job.input.amount || !cash || cash.status !== "available" || providerId(cash.source) !== charge.id ||
          charge.disputed || charge.amount_refunded > 0 || cash.net < job.input.amount) {
        throw new Error("The source charge lacks settled, undisputed funds for the release.");
      }
      const transfer = await stripe.transfers.create({ amount: job.input.amount, currency: "usd", destination: account,
        source_transaction: charge.id, metadata: { c2_job: job.id } }, stripeOptions);
      await syncTransfer(db, stripe, config, transfer);
      return transfer.id;
    }
    case "reversal": {
      const id = required(job.input.transfer);
      const transfer = await stripe.transfers.retrieve(id);
      assertTestObject(transfer);
      if (job.started_at) {
        for await (const reversal of stripe.transfers.listReversals(id, { limit: 100 })) {
          if (reversal.metadata?.c2_job !== job.id) continue;
          if (reversal.amount !== job.input.amount) throw new Error("The recorded reversal differs from the durable amount.");
          await syncTransfer(db, stripe, config, transfer);
          return reversal.id;
        }
      }
      const eligible = await one<{ cents: number }>(db, `select (t.amount-t.reversed-coalesce(sum(a.cents) filter
        (where p.status not in ('failed','canceled')),0))::integer as cents from stripe_sandbox.transfers t
        left join stripe_sandbox.payout_allocations a on a.transfer_job=t.job_id
        left join stripe_sandbox.payouts p on p.job_id=a.payout_job where t.provider_id=$1 group by t.job_id`, [id]);
      if (!job.input.amount || !eligible || eligible.cents < job.input.amount) {
        throw new Error("Only unspent original transfer funds can be reversed automatically.");
      }
      const reversal = await stripe.transfers.createReversal(id, { amount: job.input.amount, metadata: { c2_job: job.id } }, stripeOptions);
      await syncTransfer(db, stripe, config, await stripe.transfers.retrieve(id));
      return reversal.id;
    }
    case "payout": {
      const account = required(job.input.account);
      const payload = job.input as Job["input"] & { method?: string; destination?: string };
      if (!payload.amount || !["instant","standard"].includes(payload.method ?? "")) throw new Error("Payout terms are incomplete.");
      const saved = await one<{ provider_id: string | null }>(db, "select provider_id from stripe_sandbox.payouts where job_id=$1", [job.id]);
      if (saved?.provider_id) return saved.provider_id;
      if (job.started_at) {
        const since = Math.floor(job.started_at.getTime() / 1000) - 120;
        for await (const payout of stripe.payouts.list({ created: { gte: since }, limit: 100 }, { stripeAccount: account })) {
          if (payout.metadata?.c2_job !== job.id) continue;
          await syncPayout(db, stripe, config, payout, account);
          return payout.id;
        }
      }
      await validatePayoutDispatch(db, stripe, job.id);
      const payout = await stripe.payouts.create({
        amount: payload.amount, currency: "usd", source_type: "card",
        method: payload.method === "instant" ? "instant" : "standard", destination: payload.destination,
        metadata: { c2_job: job.id },
      }, { ...stripeOptions, stripeAccount: account });
      await syncPayout(db, stripe, config, payout, account);
      return payout.id;
    }
  }
}

async function dispatchMerchantRefund(
  db: Client, stripe: Stripe, config: SandboxConfig, job: Job, chargeId: string,
  route: { merchant_account_id: string; phase: string; gross: number },
  stripeOptions: Stripe.RequestOptions,
) {
  if (!await one(db, "select 1 where stripe_sandbox.direct_refund_authorized($1,$2)", [job.id, chargeId])) {
    throw new Error("Connected refund has no matching policy or finance authorization.");
  }
  const merchant = route.merchant_account_id;
  if (!merchant || merchant === config.platform) throw new Error("Connected refund requires the original merchant.");
  const scope = { stripeAccount: merchant };
  const amount = job.input.amount;
  if (!amount || !Number.isSafeInteger(amount) || amount < 1 || amount > route.gross) throw new Error("Invalid refund amount.");

  // Recover an ambiguous response before checking whether funds moved.
  if (job.started_at) {
    for await (const refund of stripe.refunds.list({ charge: chargeId, limit: 100 }, scope)) {
      if (refund.metadata?.c2_job !== job.id) continue;
      await syncRefund(db, stripe, config, refund, merchant);
      return refund.id;
    }
  }

  if (!safeIdempotencyWindow(job.started_at)) {
    throw new Error("Provider idempotency window requires reconciliation");
  }
  const charge = await stripe.charges.retrieve(chargeId, {}, scope);
  assertTestObject(charge);
  if (charge.id !== chargeId || charge.currency !== "usd" || !charge.paid || !charge.captured ||
      charge.amount_captured !== route.gross || charge.disputed || charge.amount_refunded + amount > charge.amount_captured ||
      await one(db, `select 1 where exists (
        select from stripe_sandbox.disputes where charge_id=$1 and status not in ('won','warning_closed')
      ) or exists (
        select from stripe_sandbox.refunds where charge_id=$1 and status not in ('succeeded','failed','canceled')
      )`, [chargeId])) {
    throw new Error("Refund would exceed the capture or conflict with an open refund or dispute.");
  }
  const basis = job.input.v1_basis;
  if (basis) {
    if (basis.principal + basis.fee !== amount || charge.amount_refunded !== basis.refunded_before) {
      throw new Error("The approved amount needs review against the latest merchant charge.");
    }
    if (basis.fee_ref) {
      const fee = await stripe.applicationFees.retrieve(basis.fee_ref);
      assertTestObject(fee);
      if (fee.id !== basis.fee_ref || fee.currency !== "usd" || fee.amount !== 299 || providerId(fee.charge) !== charge.id || providerId(fee.account) !== merchant ||
        fee.amount_refunded !== basis.fee_before || basis.fee > fee.amount - fee.amount_refunded) {
        throw new Error("The approved fee reversal differs from the current application fee.");
      }
    } else if (basis.fee > 0 || (route.phase === "deposit" && basis.refunded_before > 0)) {
      throw new Error("Prior refunds or fee reversal require the original application fee evidence.");
    }
  }
  const balance = await stripe.balance.retrieve({}, scope);
  assertTestObject(balance);
  const available = balance.available.find(entry => entry.currency === "usd");
  if ((available?.source_types?.card ?? 0) < amount) {
    throw Object.assign(new Error("Merchant card balance cannot fund the approved refund."), { type: "SandboxMerchantRefundUnfunded" });
  }

  const fullRefund = route.phase === "deposit" && charge.amount_refunded + amount === route.gross;
  if (basis && basis.fee > 0 && (!fullRefund || basis.refunded_before !== 0)) throw new Error("Partial fee reversal requires an explicit finance allocation.");
  const refundFee = basis ? basis.fee > 0 : fullRefund;
  const refund = await stripe.refunds.create({ charge: chargeId, amount, refund_application_fee: refundFee,
    reason: "requested_by_customer", metadata: { c2_job: job.id } }, { ...stripeOptions, ...scope });
  await syncRefund(db, stripe, config, refund, merchant);
  return refund.id;
}

export async function runSandboxTick(db: Client, stripe: Stripe, config: SandboxConfig, directEventsOnly = false) {
  const lock = await one<{ claimed: boolean }>(db, "select pg_try_advisory_lock(30584121) as claimed");
  if (!lock?.claimed) return { busy: true, inbox: 0, submitted: 0 };
  let inbox = 0;
  let submitted = 0;
  try {
    await assertSandboxPlatform(stripe, config);
    const events = await db.query<Inbox>(`select * from stripe_sandbox.inbox i where processed_at is null and next_attempt_at<=now()
      and (not $1::boolean or i.kind like 'application_fee.%' or exists (
        select 1 from stripe_sandbox.merchant_accounts m where m.account_id=i.account_id
      )) order by received_at,id limit 100`, [directEventsOnly]);
    for (const event of events.rows) {
      try {
        await handleInbox(db, stripe, config, event);
        if (!event.kind.startsWith("application_fee.") && (event.account_id === config.platform ||
            await one(db,"select 1 from stripe_sandbox.merchant_accounts where account_id=$1",[event.account_id]))) {
          await syncGroupEvent(db, stripe, config, event);
        }
        await db.query("update stripe_sandbox.inbox set processed_at=now(),last_error=null where id=$1", [event.id]);
        inbox++;
      } catch (error) {
        await db.query(`update stripe_sandbox.inbox set attempts=attempts+1,
          next_attempt_at=now()+make_interval(secs=>least(900,15*power(2,least(attempts,6)))::integer),last_error=$2 where id=$1`,
        [event.id, safeProviderFailure(error)]);
      }
    }
    const rewards=await db.query<{id:string;state:string}>("select id,state from platform_ops.reward_settlements where state in ('captured','settled','review') order by created_at limit 50");
    for(const reward of rewards.rows) {
      try {
        if(reward.state==='captured') await settleSandboxReward(db,stripe,config,reward.id);
        else await reconcileRewardUnwind(db,stripe,config,reward.id);
      } catch(error) { console.warn('Reward settlement deferred',safeProviderFailure(error)); }
    }
    await db.query(`select platform_ops.release_abandoned_reward(d.id) from platform_ops.reward_settlements d
      join stripe_sandbox.checkouts k on k.id=d.checkout_id where d.state='reserved' and k.status='expired'`);
    if (directEventsOnly) return { busy: false, inbox, submitted };
    await queueCheckoutExpiryAndRefunds(db);
    await db.query("select group_pay.expire_deadlines()");
    await db.query("select booking_engine.finalize_due_v1_completions()");
    await expireGroupSessions(db,stripe);
    await refreshGroupFunds(db,stripe,config);
    await refundLateGroupCaptures(db,stripe,config);
    await releaseCompletedGroupGuests(db,stripe,config);
    await refreshPendingCash(db, stripe, config);
    await queueTransfers(db);
    await queueReversals(db);

    const jobs = await db.query<Job>(`select * from stripe_sandbox.jobs where status='queued' and next_attempt_at<=now()
      order by case operation when 'expire' then 0 when 'refund' then 1 when 'reversal' then 2 else 3 end,created_at,id limit 100`);
    for (const job of jobs.rows) {
      if (!safeIdempotencyWindow(job.started_at) && job.operation !== "refund") {
        await db.query("update stripe_sandbox.jobs set status='review',last_error='Provider idempotency window requires reconciliation' where id=$1", [job.id]);
        continue;
      }
      await db.query("update stripe_sandbox.jobs set started_at=coalesce(started_at,now()),attempts=attempts+1 where id=$1", [job.id]);
      try {
        const provider = await dispatchSandboxJob(db, stripe, config, job);
        await db.query("update stripe_sandbox.jobs set status='submitted',result_id=$2,last_error=null where id=$1", [job.id, provider]);
        submitted++;
      } catch (error) {
        const retry = refundRetry(error);
        await db.query(`update stripe_sandbox.jobs set status=$2,last_error=$3,
          next_attempt_at=now()+make_interval(secs=>$4),
          started_at=case when $5 then $6::timestamptz else started_at end
          where id=$1 and status='queued'`,
          [job.id, retry.delaySeconds === null ? "review" : "queued", retry.failure, retry.delaySeconds ?? 0,
            retry.waiting, job.started_at]);
      }
    }
    const sellers = await db.query<{ business_id: string }>(`select business_id from stripe_sandbox.sellers
      where active and paused_reason is null and standard_after<=now() order by business_id`);
    for (const seller of sellers.rows) {
      try {
        await standardPayout(db, stripe, seller.business_id);
      } catch (error) {
        // Stay fail-closed on missing balance or capability data. Retry from a fresh read on the next tick.
        console.warn("Stripe sandbox standard payout check deferred", safeProviderFailure(error));
      }
    }
    return { busy: false, inbox, submitted };
  } finally {
    await db.query("select pg_advisory_unlock(30584121)");
  }
}
