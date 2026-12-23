import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import type { Client } from "pg";
import { percentageCents } from "../payments/model.ts";
import { assertTestObject, type SandboxConfig } from "./config.ts";
import { atomic, one, type Seller } from "./store.ts";

export type Lot = { job_id: string; available: number; source?: "group" };

export async function eligibleLots(db: Client, business: string) {
  const individual=(await db.query<Lot>(`select t.job_id, (t.amount-t.reversed-coalesce(sum(a.cents) filter (
    where p.status not in ('failed','canceled')),0))::integer as available
    from stripe_sandbox.transfers t
    join stripe_sandbox.charges c on c.id=t.charge_id
    left join stripe_sandbox.payout_allocations a on a.transfer_job=t.job_id
    left join stripe_sandbox.payouts p on p.job_id=a.payout_job
    where t.business_id=$1 and t.connected_available and t.provider_id is not null and c.external_refunded=0
      and not trust_ops.financial_hold(c.booking_id)
      and not exists (select from stripe_sandbox.charges other
        join stripe_sandbox.disputes d on d.charge_id=other.id
        where other.booking_id=c.booking_id and d.status not in ('won','warning_closed'))
      and not exists (select from stripe_sandbox.jobs j where j.operation='refund' and j.input->>'charge'=c.id
        and j.status in ('queued','review'))
    group by t.job_id,c.recorded_at having t.amount-t.reversed-coalesce(sum(a.cents) filter (
      where p.status not in ('failed','canceled')),0)>0 order by c.recorded_at,t.job_id`, [business])).rows;
  const group=(await db.query<Lot>(`select t.id as job_id,
    (t.cents-t.reversed_cents-coalesce(sum(a.cents) filter(where pay.status not in ('failed','canceled')),0))::integer as available,
    'group'::text as source
    from group_pay.transfers t join group_pay.charges c on c.id=t.charge_id
    join group_pay.checkouts ck on ck.id=c.checkout_id join group_ops.events e on e.id=ck.event_id
    join group_pay.plans plan on plan.quote_id=e.accepted_quote
    join group_ops.quote_items current_item on current_item.quote_id=e.accepted_quote and current_item.guest_id=t.guest_id
    join group_pay.completions done on done.event_id=e.id and done.guest_id=t.guest_id
    left join stripe_sandbox.group_payout_allocations a on a.transfer_id=t.id
    left join stripe_sandbox.payouts pay on pay.job_id=a.payout_job
    where t.business_id=$1 and t.connected_available and t.provider_id is not null and t.status='submitted'
      and plan.state='confirmed' and c.disposition='accepted'
      and c.refunded_cents=0 and c.disputed_cents=0
      and not exists(select from group_pay.refund_jobs job where job.charge_id=c.id and job.status in ('queued','review'))
    group by t.id,c.recorded_at having t.cents-t.reversed_cents-coalesce(sum(a.cents) filter(
      where pay.status not in ('failed','canceled')),0)>0 order by c.recorded_at,t.id`,[business])).rows;
  return [...individual,...group];
}

export function allocatePayout(lots: Lot[], gross: number) {
  if (!Number.isSafeInteger(gross) || gross <= 0) throw new Error("A payout requires positive whole cents.");
  let remaining = gross;
  const allocations: { job: string; cents: number; source?: "group" }[] = [];
  for (const lot of lots) {
    if (remaining === 0) break;
    const cents = Math.min(remaining, lot.available);
    if (cents <= 0) continue;
    allocations.push(lot.source==="group" ? { job:lot.job_id,cents,source:"group" } : { job:lot.job_id,cents });
    remaining -= cents;
  }
  if (remaining) throw new Error("The payout exceeds these settled and released booking lots.");
  return allocations;
}

export function verifiedInstantPricing(gross: number, providerNet: number, eligibleLots: number, costBasisPoints: number) {
  if (!Number.isSafeInteger(gross) || !Number.isSafeInteger(providerNet) || gross <= 0 ||
      providerNet <= 0 || providerNet > gross || gross > eligibleLots) return null;
  const fee = gross - providerNet;
  return fee === percentageCents(gross, costBasisPoints) ? { gross, fee, net: providerNet } : null;
}

function cardUsd(entries: Stripe.Balance.Available[]) {
  return entries.find((item) => item.currency === "usd")?.source_types?.card ?? 0;
}

async function sellerCapacity(stripe: Stripe, seller: Seller) {
  const account = seller.account_id;
  const [profile, settings, balance] = await Promise.all([
    stripe.accounts.retrieve(account),
    stripe.balanceSettings.retrieve({}, { stripeAccount: account }),
    stripe.balance.retrieve({ expand: ["instant_available.net_available"] }, { stripeAccount: account }),
  ]);
  assertTestObject(balance);
  if (profile.id !== account || !profile.payouts_enabled || profile.country !== "US" ||
      profile.default_currency !== "usd" || settings.payments?.payouts?.schedule?.interval !== "manual") {
    throw new Error("The connected sandbox account must be eligible for USD payouts and use manual scheduling.");
  }
  return balance;
}

async function instantCapacity(db: Client, stripe: Stripe, config: SandboxConfig, seller: Seller) {
  const destination = seller.instant_destination;
  if (!destination || seller.instant_cost_bps === null || !seller.instant_after ||
      seller.instant_after > new Date() || config.instantCap <= 0) throw new Error("Instant cashout is not enabled for this sandbox account.");
  const [balance, external, lots, used] = await Promise.all([
    sellerCapacity(stripe, seller),
    stripe.accounts.retrieveExternalAccount(seller.account_id, destination),
    eligibleLots(db, seller.business_id),
    one<{ amount: number }>(db, `select coalesce(sum(gross),0)::integer as amount from stripe_sandbox.payouts
      where method='instant' and status not in ('failed','canceled')
      and (created_at at time zone 'America/Chicago')::date=(now() at time zone 'America/Chicago')::date`),
  ]);
  if (!external.available_payout_methods?.includes("instant")) throw new Error("The Stripe destination does not support instant payouts.");
  const usd = balance.instant_available?.find((amount) => amount.currency === "usd");
  const entry = usd?.net_available?.find((amount) => amount.destination === destination);
  const locallyEligible = lots.reduce((sum, lot) => sum + lot.available, 0);
  const gross = usd?.amount ?? 0;
  const pricing = verifiedInstantPricing(gross, entry?.amount ?? 0, locallyEligible, seller.instant_cost_bps);
  // Require the full provider net quote and the card funding category. A partial
  // gross preview cannot reliably infer a Stripe dashboard fee rule.
  if (!pricing || gross !== usd?.source_types?.card || pricing.net !== entry?.source_types?.card ||
      gross > config.instantCap - (used?.amount ?? 0)) throw new Error("Current instant capacity or provider fee does not match eligible booking funds.");
  return { ...pricing, destination, last4: /^[0-9]{4}$/.test(external.last4 ?? "") ? external.last4 : null };
}

async function reserve(db: Client, seller: Seller, gross: number, net: number, method: "instant" | "standard", quote?: string, destination?: string) {
  const allocations = allocatePayout(await eligibleLots(db, seller.business_id), gross);
  const id = randomUUID();
  await db.query("insert into stripe_sandbox.jobs(id,operation,operation_key,input) values($1,'payout',$2,$3)",
    [id, `payout:${id}`, { account: seller.account_id, amount: net, method, destination }]);
  await db.query("insert into stripe_sandbox.payouts(job_id,business_id,quote_id,gross,net,method) values($1,$2,$3,$4,$5,$6)",
    [id, seller.business_id, quote ?? null, gross, net, method]);
  for (const item of allocations) {
    if (item.source==="group") await db.query("insert into stripe_sandbox.group_payout_allocations values($1,$2,$3)",[id,item.job,item.cents]);
    else await db.query("insert into stripe_sandbox.payout_allocations values($1,$2,$3)", [id, item.job, item.cents]);
  }
  return id;
}

async function lockSeller(db: Client, business: string) {
  const row = await one<Seller>(db, "select * from stripe_sandbox.sellers where business_id=$1 and active and paused_reason is null for update", [business]);
  if (!row) throw new Error("Sandbox seller payouts are unavailable.");
  return row;
}

export async function quoteInstant(db: Client, stripe: Stripe, config: SandboxConfig, business: string) {
  const seller = await one<Seller>(db, "select * from stripe_sandbox.sellers where business_id=$1 and active and paused_reason is null", [business]);
  if (!seller) throw new Error("Sandbox seller payouts are unavailable.");
  const quote = await instantCapacity(db, stripe, config, seller);
  const row = await one<{ id: string }>(db, `insert into stripe_sandbox.payout_quotes (business_id,destination,destination_last4,gross,fee,expires_at)
    values($1,$2,$3,$4,$5,clock_timestamp()+interval '2 minutes') returning id`, [business, quote.destination, quote.last4, quote.gross, quote.fee]);
  return { id: row!.id, gross: quote.gross, fee: quote.fee, net: quote.net };
}

export async function acceptInstant(db: Client, stripe: Stripe, config: SandboxConfig, business: string, quoteId: string) {
  return atomic(db, async () => {
    await db.query("select pg_advisory_xact_lock(30584122)");
    const seller = await lockSeller(db, business);
    const previous = await one<{ job_id: string }>(db, "select job_id from stripe_sandbox.payouts where quote_id=$1 and business_id=$2", [quoteId, business]);
    if (previous) return previous.job_id;
    const approved = await one<{ destination: string; gross: number; net: number }>(db,
      "select * from stripe_sandbox.payout_quotes where id=$1 and business_id=$2 and consent_at is null and expires_at>now()",
      [quoteId, business]);
    if (!approved) throw new Error("This sandbox cashout quote expired.");
    const current = await instantCapacity(db, stripe, config, seller);
    if (approved.destination !== current.destination || approved.gross !== current.gross || approved.net !== current.net) {
      throw new Error("The available amount or fee changed. Request a new quote.");
    }
    const payout = await reserve(db, seller, current.gross, current.net, "instant", quoteId, current.destination);
    const consented = await db.query(`update stripe_sandbox.payout_quotes set consent_at=clock_timestamp()
      where id=$1 and expires_at>clock_timestamp()`, [quoteId]);
    if (!consented.rowCount) throw new Error("This sandbox cashout quote expired.");
    return payout;
  });
}

export async function standardPayout(db: Client, stripe: Stripe, business: string) {
  return atomic(db, async () => {
    const seller = await lockSeller(db, business);
    if (seller.standard_after > new Date()) return;
    const lots = await eligibleLots(db, business);
    const eligible = lots.reduce((sum, lot) => sum + lot.available, 0);
    if (!eligible) return;
    const balance = await sellerCapacity(stripe, seller);
    const amount = Math.min(eligible, cardUsd(balance.available));
    if (amount > 0) return reserve(db, seller, amount, amount, "standard");
  });
}

export async function validatePayoutDispatch(db: Client, stripe: Stripe, job: string) {
  const payout = await one<{
    business_id: string; gross: number; net: number; method: string; destination: string | null; status: string;
  }>(db, `select p.*, q.destination from stripe_sandbox.payouts p
    left join stripe_sandbox.payout_quotes q on q.id=p.quote_id where p.job_id=$1`, [job]);
  if (!payout || payout.status !== "reserved") throw new Error("Payout is no longer an open reservation.");
  const seller = await one<Seller>(db, "select * from stripe_sandbox.sellers where business_id=$1 and active and paused_reason is null", [payout.business_id]);
  if (!seller) throw new Error("The sandbox seller is no longer eligible.");
  const frozen = await one(db, `select 1 from stripe_sandbox.payout_allocations a join stripe_sandbox.transfers t on t.job_id=a.transfer_job
    join stripe_sandbox.charges c on c.id=t.charge_id where a.payout_job=$1 and (
      c.external_refunded>0 or t.reversed>0 or not t.connected_available or exists (
        select from stripe_sandbox.charges linked join stripe_sandbox.disputes d on d.charge_id=linked.id
        where linked.booking_id=c.booking_id and d.status not in ('won','warning_closed')
      )) limit 1`, [job]);
  if (frozen) throw new Error("Payout allocations are under review.");
  const frozenGroup=await one(db,`select 1 from stripe_sandbox.group_payout_allocations a
    join group_pay.transfers t on t.id=a.transfer_id join group_pay.charges c on c.id=t.charge_id
    join group_pay.checkouts ck on ck.id=c.checkout_id join group_ops.events e on e.id=ck.event_id
    join group_pay.plans plan on plan.quote_id=e.accepted_quote
    left join group_ops.quote_items current_item on current_item.quote_id=e.accepted_quote and current_item.guest_id=t.guest_id
    where a.payout_job=$1 and (not t.connected_available or t.reversed_cents>0 or c.refunded_cents>0 or
      c.disputed_cents>0 or plan.state<>'confirmed' or current_item.guest_id is null) limit 1`,[job]);
  if (frozenGroup) throw new Error("A group payout allocation is under review.");
  const sources = await db.query<{ id: string }>(`select distinct linked.id
    from stripe_sandbox.payout_allocations a join stripe_sandbox.transfers t on t.job_id=a.transfer_job
    join stripe_sandbox.charges source on source.id=t.charge_id
    join stripe_sandbox.charges linked on linked.booking_id=source.booking_id and linked.disposition='accepted'
    where a.payout_job=$1`, [job]);
  for (const source of sources.rows) {
    const charge = await stripe.charges.retrieve(source.id);
    assertTestObject(charge);
    if (charge.id !== source.id || charge.disputed || charge.amount_refunded > 0) {
      throw new Error("Provider charge has a refund or dispute requiring review.");
    }
  }
  const groupSources=await db.query<{id:string}>(`select distinct c.id from stripe_sandbox.group_payout_allocations a
    join group_pay.transfers t on t.id=a.transfer_id join group_pay.charges c on c.id=t.charge_id
    where a.payout_job=$1`,[job]);
  for (const source of groupSources.rows) {
    const charge=await stripe.charges.retrieve(source.id);
    assertTestObject(charge);
    if (charge.disputed || charge.amount_refunded>0) throw new Error("Group source charge requires review.");
  }
  const balance = await sellerCapacity(stripe, seller);
  if (payout.method === "instant") {
    if (!payout.destination || payout.destination !== seller.instant_destination || !seller.instant_after ||
        seller.instant_after > new Date() || seller.instant_cost_bps === null) throw new Error("The instant destination changed.");
    const external = await stripe.accounts.retrieveExternalAccount(seller.account_id, payout.destination);
    const usd = balance.instant_available?.find((amount) => amount.currency === "usd");
    const entry = usd?.net_available?.find((amount) => amount.destination === payout.destination);
    const current = verifiedInstantPricing(usd?.amount ?? 0, entry?.amount ?? 0, payout.gross, seller.instant_cost_bps);
    if (!current || !external.available_payout_methods?.includes("instant") || current.gross !== payout.gross ||
        current.net !== payout.net || usd?.source_types?.card !== payout.gross || entry?.source_types?.card !== payout.net) {
      throw new Error("Instant payout terms changed before sending.");
    }
  } else if (seller.standard_after > new Date() || cardUsd(balance.available) < payout.gross) {
    throw new Error("The standard payout no longer has sufficient available card funds.");
  }
}
