import { sandboxConfig } from "./config";
import { sandboxDb } from "./store";

export async function loadAppointmentFunds(booking: string, business: string, status: string) {
  const config = sandboxConfig();
  if (!config) return [];
  return sandboxDb(config, async db => {
    const { rows } = await db.query<{ label: string }>(`
      select distinct case
        when c.external_refunded > 0 or trust_ops.financial_hold(c.booking_id)
          or seller.paused_reason is not null or not seller.active
          or exists (select from stripe_sandbox.disputes d where d.charge_id=c.id and d.status not in ('won','warning_closed'))
          then 'Unavailable for payout'
        when t.amount > t.reversed and allocation.paid >= t.amount-t.reversed then 'Paid out'
        when t.amount > t.reversed and allocation.reserved >= t.amount-t.reversed then 'Payout pending'
        when t.provider_id is not null and t.connected_available and t.amount > t.reversed then 'Released'
        when $3 in ('confirmed','in_progress') then 'Held'
        when $3='completed' then 'Pending release'
        else 'Unavailable for payout'
      end as label
      from stripe_sandbox.charges c
      join stripe_sandbox.checkouts ck on ck.id=c.checkout_id
      join stripe_sandbox.snapshots s on s.id=ck.snapshot_id
      join stripe_sandbox.sellers seller on seller.business_id=s.business_id
      left join stripe_sandbox.transfers t on t.charge_id=c.id
      left join lateral (
        select coalesce(sum(a.cents) filter (where p.status='paid'),0) paid,
          coalesce(sum(a.cents) filter (where p.status not in ('failed','canceled')),0) reserved
        from stripe_sandbox.payout_allocations a join stripe_sandbox.payouts p on p.job_id=a.payout_job
        where a.transfer_job=t.job_id
      ) allocation on true
      where c.booking_id=$1 and s.business_id=$2 and c.disposition='accepted'
      order by label`, [booking, business, status]);
    return rows.map(row => row.label);
  });
}
