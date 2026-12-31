import "server-only";
import { assertTestObject, stripeClient, type SandboxConfig } from "./config";
import { eligibleLots } from "./payouts";
import { one, sandboxDb, type Seller } from "./store";
import { rowId } from "../validation";

export async function loadEarnings(config: SandboxConfig, businessId: string, query: { cashout?: string; trendSince?: string } = {}) {
  return sandboxDb(config, async (db) => {
    const seller = await one<Seller>(db, "select * from stripe_sandbox.sellers where business_id=$1", [businessId]);
    const payouts = await db.query<{ job_id: string; method: string; gross: number; net: number; status: string; arrival_at: Date | null; created_at: Date; destination_last4: string | null }>(
      `select p.job_id,p.method,p.gross,p.net,p.status,p.arrival_at,p.created_at,q.destination_last4
      from stripe_sandbox.payouts p left join stripe_sandbox.payout_quotes q on q.id=p.quote_id and q.business_id=p.business_id
      where p.business_id=$1 order by p.created_at desc limit 30`,
      [businessId],
    );
    const lots = seller ? await eligibleLots(db, businessId) : [];
    const quote = rowId.safeParse(query.cashout).success ? await one<{ id: string; gross: number; fee: number; net: number; destination_last4: string | null }>(db,
      `select id,gross,fee,net,destination_last4 from stripe_sandbox.payout_quotes
      where id=$1 and business_id=$2 and expires_at>now() and consent_at is null`, [query.cashout, businessId]) : undefined;
    const totals = await one<{ captured: number; gross_service: number; held: number; pending: number; paid_out: number; in_transit: number }>(db, `select
      coalesce(sum(c.gross-c.external_refunded) filter (where c.disposition='accepted'),0)::integer captured,
      coalesce(sum(case when c.phase='deposit' then s.deposit else c.gross end)
        filter (where c.disposition='accepted'),0)::integer gross_service,
      coalesce(sum(s.deposit) filter (where c.phase='deposit' and c.disposition='accepted'
        and c.external_refunded=0 and b.status in ('confirmed','in_progress')),0)::integer held,
      coalesce(sum(coalesce(t.amount,case when c.phase='deposit' then s.deposit else c.gross end))
        filter (where b.status='completed' and c.disposition='accepted' and c.external_refunded=0
          and (t.job_id is null or (t.amount>0 and not t.connected_available))),0)::integer pending,
      (select coalesce(sum(p.net),0)::integer from stripe_sandbox.payouts p where p.business_id=$1 and p.status='paid') paid_out,
      (select coalesce(sum(p.net),0)::integer from stripe_sandbox.payouts p where p.business_id=$1 and p.status='in_transit') in_transit
      from stripe_sandbox.charges c join stripe_sandbox.checkouts ck on ck.id=c.checkout_id
      join stripe_sandbox.snapshots s on s.id=ck.snapshot_id join stripe_sandbox.booking_status b on b.id=c.booking_id
      left join stripe_sandbox.transfers t on t.charge_id=c.id where s.business_id=$1`, [businessId]);
    const charges = seller ? (await db.query<{
      id: string; booking_id: string; phase: string; gross: number; disposition: string;
      recorded_at: Date; receipt_url: string | null; external_refunded: number;
      seller_net: number | null; service_processing: number | null; commission: number | null; reversed: number | null;
    }>(`
      select c.id,c.booking_id,c.phase,c.gross,c.disposition,c.recorded_at,to_jsonb(c)->>'receipt_url' receipt_url,
        c.external_refunded,t.amount-t.reversed seller_net,t.service_processing,t.commission,t.reversed
      from stripe_sandbox.charges c join stripe_sandbox.checkouts ck on ck.id=c.checkout_id
      join stripe_sandbox.snapshots s on s.id=ck.snapshot_id
      left join stripe_sandbox.transfers t on t.charge_id=c.id and t.business_id=s.business_id
      where s.business_id=$1 order by c.recorded_at desc limit 30`, [businessId],
    )).rows : [];
    const trend = query.trendSince && seller ? (await db.query<{ amount: number; recorded_at: Date }>(`
      select t.amount-t.reversed amount,c.recorded_at
      from stripe_sandbox.transfers t join stripe_sandbox.charges c on c.id=t.charge_id
      where t.business_id=$1 and t.provider_id is not null and c.recorded_at >= $2::timestamptz
      order by c.recorded_at`, [businessId, query.trendSince],
    )).rows : [];
    return {
      seller, payouts: payouts.rows, charges, trend, quote,
      available: lots.reduce((sum, lot) => sum + lot.available, 0),
      pending: totals?.pending ?? 0, held: totals?.held ?? 0, captured: totals?.captured ?? 0,
      grossService: totals?.gross_service ?? 0, paidOut: totals?.paid_out ?? 0, inTransit: totals?.in_transit ?? 0,
    };
  });
}

export async function loadDirectEarnings(config: SandboxConfig, businessId: string) {
  if (!config.direct?.businesses.includes(businessId) && !config.merchantSelfOnboarding) return null;
  const stripe = stripeClient(config);
  return sandboxDb(config, async (db) => {
    const directAccounts = (await db.query<{ account_id: string }>(`
      select account_id from stripe_sandbox.merchant_accounts where business_id=$1 order by account_id`, [businessId])).rows;
    const directTotals = await one<{ service: number; processing: number; net: number; counted: number; settled: number }>(db, `
      with captures as (
        select c.gross,case when c.phase='deposit' and not exists(select from platform_ops.reward_settlements d where d.checkout_id=c.checkout_id) then s.protection else 0 end as application_fee,
          x.fee as total_fee,x.net,x.transaction_id
        from stripe_sandbox.charges c join stripe_sandbox.payment_routes r on r.booking_id=c.booking_id
        join stripe_sandbox.checkouts ck on ck.id=c.checkout_id join stripe_sandbox.snapshots s on s.id=ck.snapshot_id
        left join stripe_sandbox.cash x on x.account_id=r.merchant_account_id and x.transaction_id=c.balance_txn and x.source_id=c.id
        where r.business_id=$1 and r.architecture='direct_v1' and c.disposition='accepted'
        union all
        select c.cents,(select coalesce(sum(l.booking_fee_cents),0)::int from group_pay.checkout_lines l where l.checkout_id=k.id),
          c.fee_cents,c.net_cents,c.balance_transaction
        from group_pay.charges c join group_pay.checkouts k on k.id=c.checkout_id
        join group_ops.quotes q on q.id=k.quote_id join group_ops.events e on e.id=k.event_id
        where e.business_id=$1 and q.merchant_account_id is not null and c.disposition='accepted'
      )
      select coalesce(sum(gross-application_fee),0)::int service,coalesce(sum(total_fee-application_fee),0)::int processing,
        coalesce(sum(net),0)::int net,count(*)::int counted,count(transaction_id)::int settled
      from captures`, [businessId]);
    const direct = await Promise.all(directAccounts.map(async ({ account_id }) => {
      const scope = { stripeAccount: account_id };
      try {
        const [balance,payouts] = await Promise.all([stripe.balance.retrieve({}, scope), stripe.payouts.list({ limit: 30 }, scope)]);
        assertTestObject(balance);
        payouts.data.forEach(assertTestObject);
        return {
          accountId: account_id, available: balance.available.find(row => row.currency === "usd")?.amount ?? 0,
          pending: balance.pending.find(row => row.currency === "usd")?.amount ?? 0,
          payouts: payouts.data.filter(row => row.currency === "usd"),
        };
      } catch {
        return { accountId: account_id, available: null, pending: null, payouts: null };
      }
    }));
    return { totals: directTotals, accounts: direct };
  });
}
