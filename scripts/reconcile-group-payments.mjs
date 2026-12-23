import assert from "node:assert/strict";
import { connectLocalLedger } from "./payment-simulation-store.mjs";

const db=await connectLocalLedger();
try {
  const charges=(await db.query(`select c.id,c.cents,c.disposition,c.fee_cents,c.net_cents,c.refunded_cents,c.disputed_cents,
    coalesce(sum(a.cents),0)::integer as allocated
    from group_pay.charges c left join group_pay.allocations a on a.charge_id=c.id
    group by c.id order by c.recorded_at,c.id`)).rows;
  let captured=0,refunded=0,fees=0,net=0;
  for (const charge of charges) {
    assert.equal(charge.allocated,charge.disposition==="accepted"?charge.cents:0,`Allocation ${charge.id}`);
    assert.ok(charge.refunded_cents>=0 && charge.refunded_cents<=charge.cents,`Refund bounds ${charge.id}`);
    assert.ok(charge.disputed_cents>=0 && charge.disputed_cents<=charge.cents,`Dispute bounds ${charge.id}`);
    if (charge.fee_cents!==null && charge.net_cents!==null) {
      assert.equal(charge.fee_cents+charge.net_cents,charge.cents,`Provider balance ${charge.id}`);
      fees+=charge.fee_cents;net+=charge.net_cents;
    }
    const refunds=(await db.query(`select coalesce(sum(cents) filter(where status='succeeded'),0)::integer as succeeded,
      coalesce(sum(cents) filter(where status in ('pending','requires_action')),0)::integer as pending
      from group_pay.refunds where charge_id=$1`,[charge.id])).rows[0];
    assert.ok(refunds.succeeded+refunds.pending<=charge.refunded_cents,`Refund event overstates ${charge.id}`);
    const jobs=(await db.query(`select coalesce(sum(j.cents) filter(where j.status='submitted' and r.status='succeeded'),0)::integer as completed
      from group_pay.refund_jobs j left join group_pay.refunds r on r.id=j.provider_id where j.charge_id=$1`,[charge.id])).rows[0];
    assert.ok(jobs.completed<=charge.refunded_cents,`Refund job overstates ${charge.id}`);
    captured+=charge.cents;refunded+=charge.refunded_cents;
  }
  const transferErrors=(await db.query(`select t.id from group_pay.transfers t where t.cents<0 or t.reversed_cents>t.cents
    or t.commission_cents<0 or t.commission_cents>4000`)).rows;
  assert.equal(transferErrors.length,0,"Invalid group transfer or acquisition amount");
  const releaseErrors=(await db.query(`select c.id from group_pay.charges c where c.disposition='accepted'
    and (select coalesce(sum(t.cents+t.commission_cents),0)::integer from group_pay.transfers t
      where t.charge_id=c.id)>coalesce(c.net_cents,0)`)).rows;
  assert.equal(releaseErrors.length,0,"Released service and commission exceed settled charge net");
  const payoutErrors=(await db.query(`select t.id from group_pay.transfers t where
    (select coalesce(sum(a.cents),0)::integer from stripe_sandbox.group_payout_allocations a
      join stripe_sandbox.payouts p on p.job_id=a.payout_job
      where a.transfer_id=t.id and p.status not in ('failed','canceled'))>t.cents-t.reversed_cents`)).rows;
  assert.equal(payoutErrors.length,0,"Group payout allocations exceed unreversed transfer funds");
  const eventCommissionErrors=(await db.query(`select ck.event_id from group_pay.transfers t
    join group_pay.charges c on c.id=t.charge_id join group_pay.checkouts ck on ck.id=c.checkout_id
    group by ck.event_id having sum(t.commission_cents)>4000`)).rows;
  assert.equal(eventCommissionErrors.length,0,"Event acquisition commission exceeds one $40 cap");
  console.log(JSON.stringify({charges:charges.length,captured_cents:captured,refunded_cents:refunded,
    provider_fees_cents:fees,provider_net_cents:net,transfers_checked:true,payouts_checked:true,
    event_commissions_checked:true}));
} finally {await db.end();}
