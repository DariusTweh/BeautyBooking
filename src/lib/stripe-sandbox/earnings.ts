import { assertTestObject, stripeClient, type SandboxConfig } from "./config";
import { eligibleLots } from "./payouts";
import { one, sandboxDb, type Seller } from "./store";
import { rowId } from "../validation";

type PayoutRow = {
  job_id: string; provider_id: string | null; method: string; net: number; gross: number;
  status: string; created_at: Date; arrival_at: Date | null;
};

export async function loadEarnings(config: SandboxConfig, businessId: string, cashout?: string) {
  return sandboxDb(config, async db => {
    const seller = await one<Seller>(db, "select * from stripe_sandbox.sellers where business_id=$1", [businessId]);
    const stripe = stripeClient(config);
    const provider = seller ? await (async () => {
      const account = { stripeAccount: seller.account_id };
      const [payouts, balance] = await Promise.allSettled([
        stripe.payouts.list({ limit: 100 }, account),
        stripe.balance.retrieve({}, account),
      ]);
      if (payouts.status === "fulfilled") payouts.value.data.forEach(assertTestObject);
      if (balance.status === "fulfilled") assertTestObject(balance.value);
      return {
        payouts: payouts.status === "fulfilled" ? payouts.value.data.filter(p => p.currency === "usd") : null,
        available: balance.status === "fulfilled" ? Math.max(0, balance.value.available.find(b => b.currency === "usd")?.source_types?.card ?? 0) : null,
      };
    })() : { payouts: [], available: 0 };

    const payoutRows = (await db.query<PayoutRow>(
      "select job_id,provider_id,method,gross,net,status,created_at,arrival_at from stripe_sandbox.payouts where business_id=$1 order by created_at desc",
      [businessId],
    )).rows;
    const payoutsById = new Map(provider.payouts?.map(payout => [payout.id, payout]));
    const payoutsByJob = new Map(provider.payouts?.flatMap(payout =>
      payout.metadata?.c2_job ? [[payout.metadata.c2_job, payout]] : []));
    let unsubmitted = 0;
    let payoutFees = 0;
    const accounted = new Set<string>();
    const history = payoutRows.map(row => {
      const payout = row.provider_id ? payoutsById.get(row.provider_id) : payoutsByJob.get(row.job_id);
      const recorded = {
        id: row.job_id, method: row.method, amount: row.net, status: row.status,
        created: row.created_at, arrival: row.arrival_at, bookingLinked: true,
      };
      if (payout) {
        accounted.add(payout.id);
        if (row.net !== payout.amount || row.method !== payout.method || row.status === "review" ||
            (payout.application_fee_amount !== null && row.gross - row.net !== payout.application_fee_amount) ||
            (payout.status === "paid" && row.gross - row.net !== (payout.application_fee_amount ?? 0))) {
          return { ...recorded, status: "review" };
        }
        if (payout.status === "paid") payoutFees += row.gross - row.net;
        return {
          ...recorded, status: payout.status,
          arrival: payout.arrival_date ? new Date(payout.arrival_date * 1000) : null,
        };
      }
      if (row.status === "reserved") unsubmitted += row.gross;
      if (row.status === "paid") payoutFees += row.gross - row.net;
      return recorded;
    });
    for (const payout of provider.payouts ?? []) {
      if (accounted.has(payout.id)) continue;
      history.push({
        id: payout.id, method: payout.method, amount: payout.amount, status: payout.status,
        created: new Date(payout.created * 1000), arrival: payout.arrival_date ? new Date(payout.arrival_date * 1000) : null,
        bookingLinked: false,
      });
    }
    history.sort((a, b) => b.created.getTime() - a.created.getTime());
    const next = history.filter(payout => ["pending", "in_transit"].includes(payout.status) && payout.arrival)
      .sort((a, b) => a.arrival!.getTime() - b.arrival!.getTime())[0];
    const lots = seller ? await eligibleLots(db, businessId) : [];
    const eligible = lots.reduce((sum, lot) => sum + lot.available, 0);
    const available = !seller?.active || seller.paused_reason ? 0 : provider.available === null ? null :
      Math.min(eligible, Math.max(0, provider.available - unsubmitted));
    const quote = rowId.safeParse(cashout).success ? await one<{ id: string; gross: number; fee: number; net: number; destination_last4: string | null }>(db,
      `select id,gross,fee,net,destination_last4 from stripe_sandbox.payout_quotes
      where id=$1 and business_id=$2 and expires_at>now() and consent_at is null`, [cashout, businessId]) : undefined;

    const totals = await one<{ held: number; pending: number; processing: number; review: number; group_held: number; group_pending: number }>(db, `
      with appointment_funds as (
        select c.phase,b.status,case when c.phase='deposit' then s.deposit else s.labor+s.materials-s.deposit end as service,
          x.availability, x.transaction_id, t.amount, t.connected_available, t.reversed, c.gross, x.fee,
          (trust_ops.financial_hold(c.booking_id) or exists (
            select from stripe_sandbox.charges linked join stripe_sandbox.disputes d on d.charge_id=linked.id
            where linked.booking_id=c.booking_id and d.status not in ('won','warning_closed')
          ) or exists (select from stripe_sandbox.jobs j where j.operation='refund' and j.input->>'charge'=c.id
            and j.status in ('queued','review'))) as restricted
        from stripe_sandbox.charges c join stripe_sandbox.checkouts ck on ck.id=c.checkout_id
        join stripe_sandbox.snapshots s on s.id=ck.snapshot_id join stripe_sandbox.booking_status b on b.id=c.booking_id
        left join stripe_sandbox.cash x on x.account_id=$2 and x.transaction_id=c.balance_txn and x.source_id=c.id
        left join stripe_sandbox.transfers t on t.charge_id=c.id
        where s.business_id=$1 and c.disposition='accepted' and c.external_refunded=0
      ), funds as (
        select *, coalesce(amount-reversed, service-round(coalesce(fee,0)::numeric*service/nullif(gross,0)),service) as outstanding
        from appointment_funds
      ), group_funds as (
        select a.cents, ck.phase, done.guest_id is not null as completed, c.availability,
          t.connected_available, t.cents as transfer_cents
        from group_pay.allocations a join group_pay.charges c on c.id=a.charge_id
        join group_pay.checkouts ck on ck.id=c.checkout_id join group_ops.events e on e.id=ck.event_id
        join group_pay.plans plan on plan.quote_id=e.accepted_quote and plan.state='confirmed'
        join group_ops.quote_items item on item.quote_id=e.accepted_quote and item.guest_id=a.guest_id
        left join group_pay.completions done on done.event_id=e.id and done.guest_id=a.guest_id
        left join group_pay.transfers t on t.charge_id=c.id and t.guest_id=a.guest_id
        where e.business_id=$1 and c.disposition='accepted' and c.refunded_cents=0 and c.disputed_cents=0
          and not exists (select from group_pay.refund_jobs j where j.charge_id=c.id and j.status in ('queued','review'))
      ) select
        coalesce(sum(service) filter (where phase='deposit' and status in ('confirmed','in_progress') and not restricted),0)::int as held,
        coalesce(sum(outstanding) filter (where status='completed' and not restricted and
          (availability is distinct from 'available' or (amount>0 and not connected_available))),0)::int as pending,
        coalesce(sum(outstanding) filter (where status='completed' and not restricted and availability='available' and amount is null),0)::int as processing,
        coalesce(sum(outstanding) filter (where restricted and not coalesce(connected_available,false)),0)::int as review,
        (select coalesce(sum(cents),0)::int from group_funds where phase='deposit' and not completed) as group_held,
        (select coalesce(sum(coalesce(transfer_cents,cents)),0)::int from group_funds where completed and
          (availability is distinct from 'available' or not coalesce(connected_available,false))) as group_pending
      from funds`, [businessId, config.platform]);
    const released = await one<{ amount: number }>(db, `select (
      (select coalesce(sum(amount-reversed),0) from stripe_sandbox.transfers where business_id=$1 and provider_id is not null)
      + (select coalesce(sum(cents-reversed_cents),0) from group_pay.transfers where business_id=$1 and provider_id is not null)
      )::int as amount`, [businessId]);
    const charges = (await db.query<{ id: string; booking_id: string; phase: string; gross: number; disposition: string; recorded_at: Date; receipt_url: string | null; external_refunded: number }>(
      `select c.id,c.booking_id,c.phase,c.gross,c.disposition,c.recorded_at,to_jsonb(c)->>'receipt_url' receipt_url,
        c.external_refunded from stripe_sandbox.charges c join stripe_sandbox.checkouts ck on ck.id=c.checkout_id
        join stripe_sandbox.snapshots s on s.id=ck.snapshot_id
        where s.business_id=$1 order by c.recorded_at desc limit 30`, [businessId],
    )).rows;
    return {
      seller, quote, history: history.slice(0, 100), next, charges, available, historyVerified: provider.payouts !== null,
      held: (totals?.held ?? 0) + (totals?.group_held ?? 0),
      pending: (totals?.pending ?? 0) + (totals?.group_pending ?? 0),
      processing: totals?.processing ?? 0, review: totals?.review ?? 0,
      net: (released?.amount ?? 0) - payoutFees,
    };
  });
}
