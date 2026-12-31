import type Stripe from 'stripe';
import type {Client} from 'pg';
import {assertSandboxPlatform,assertTestObject,type SandboxConfig} from './config.ts';
import {one} from './store.ts';
import {providerId,syncCash,syncRefund} from './provider-sync.ts';
import {directAccountForBooking} from './merchant.ts';

export async function reserveSandboxReward(db:Client,stripe:Stripe,config:SandboxConfig,actor:string,booking:string,quote:string) {
  await assertSandboxPlatform(stripe,config);
  const context=await one<{business_id:string}>(db,'select business_id from stripe_sandbox.checkout_context($1,$2)',[booking,actor]);
  if(!context)throw new Error('Reward appointment unavailable.');
  const merchant=await directAccountForBooking(db,config,booking,context.business_id);
  if(!merchant)throw new Error('A direct merchant is required.');
  const balance=await stripe.balance.retrieve();assertTestObject(balance);
  const available=balance.available.find(x=>x.currency==='usd')?.amount??0;
  const result=await one<{id:string}>(db,'select platform_ops.reserve_reward_settlement($1,$2,$3,$4,$5) as id',[actor,booking,quote,merchant,available]);
  if(!result)throw new Error('Reward reservation failed.');
  return result.id;
}

export async function reconcileRewardUnwind(db:Client,stripe:Stripe,config:SandboxConfig,id:string) {
  const d=await one<{transfer_id:string;charge_id:string;merchant:string}>(db,'select * from platform_ops.reward_settlements where id=$1',[id]);
  if(!d?.transfer_id) return;
  await assertSandboxPlatform(stripe,config);
  const transfer=await stripe.transfers.retrieve(d.transfer_id);assertTestObject(transfer);
  if(transfer.amount_reversed!==201) return;
  const reversals=await stripe.transfers.listReversals(transfer.id,{limit:100});
  if(reversals.data.length!==1 || reversals.data[0].amount!==201) throw new Error('Reward reversal requires allocation review.');
  const reversal=reversals.data[0];
  const cash=await syncCash(db,stripe,config,reversal.balance_transaction);
  const destination=providerId(reversal.destination_payment_refund);
  if(destination) {
    const returned=await stripe.refunds.retrieve(destination,{}, {stripeAccount:d.merchant});
    await syncCash(db,stripe,config,returned.balance_transaction,d.merchant);
  }
  const refunds=await stripe.refunds.list({charge:d.charge_id,limit:100},{stripeAccount:d.merchant});
  const refund=refunds.data.find(r=>r.metadata?.reward_settlement===id && r.amount===4799);
  if(!cash || !refund) return;
  await syncRefund(db,stripe,config,refund,d.merchant);
  await db.query('select platform_ops.finish_reward_unwind($1,$2,$3,$4)',[id,reversal.id,cash.id,refund.id]);
}

// Internal worker entry point. Customer-facing redemption stays disabled.
export async function settleSandboxReward(db:Client,stripe:Stripe,config:SandboxConfig,id:string) {
  const locked=await one<{ok:boolean}>(db,'select pg_try_advisory_lock(hashtextextended($1,0)) as ok',[`reward:${id}`]);
  if(!locked?.ok) return;
  try {
    const d=await one<{id:string;booking_id:string;customer_id:string;checkout_id:string;merchant:string;state:string;charge_id:string;transfer_id:string|null;started_at:Date|null}>(db,
      'select * from platform_ops.reward_settlements where id=$1',[id]);
    if(!d || !['captured','settled'].includes(d.state)) return;
    await assertSandboxPlatform(stripe,config);
    const charge=await stripe.charges.retrieve(d.charge_id,{}, {stripeAccount:d.merchant});
    assertTestObject(charge);
    if(charge.amount_captured!==4799 || (charge.application_fee_amount??0)!==0 || charge.disputed || charge.amount_refunded>0) {
      await db.query("update platform_ops.reward_settlements set state='review',last_error='ChargeRefundOrDispute' where id=$1",[id]); return;
    }
    if(d.state==='settled') return;
    if(d.started_at && Date.now()-d.started_at.getTime()>20*3600000 && !d.transfer_id) throw new Error('Reward transfer requires provider recovery review.');
    const balance=await stripe.balance.retrieve();assertTestObject(balance);
    if((balance.available.find(x=>x.currency==='usd')?.amount??0)<201) throw new Error('Insufficient available platform reward funding.');
    await db.query('update platform_ops.reward_settlements set started_at=coalesce(started_at,clock_timestamp()) where id=$1',[id]);
    await assertSandboxPlatform(stripe,config);
    const transfer=d.transfer_id ? await stripe.transfers.retrieve(d.transfer_id) : await stripe.transfers.create({
      amount:201,currency:'usd',destination:d.merchant,transfer_group:`reward_${d.id}`,
      metadata:{reward_settlement:d.id,booking_id:d.booking_id,charge_id:d.charge_id,entitlement_customer:d.customer_id},
    },{idempotencyKey:`favored-reward-supplement:${d.id}:v2`});
    assertTestObject(transfer);
    if(transfer.amount!==201 || transfer.currency!=='usd' || providerId(transfer.destination)!==d.merchant || transfer.metadata.reward_settlement!==d.id) throw new Error('Reward transfer identity disagrees.');
    await db.query('update platform_ops.reward_settlements set transfer_id=$2 where id=$1 and (transfer_id is null or transfer_id=$2)',[id,transfer.id]);
    const platform=await syncCash(db,stripe,config,transfer.balance_transaction);
    const payment=providerId(transfer.destination_payment);
    if(!payment) throw new Error('Awaiting reward destination payment.');
    const received=await stripe.charges.retrieve(payment,{}, {stripeAccount:d.merchant});assertTestObject(received);
    const merchant=await syncCash(db,stripe,config,received.balance_transaction,d.merchant);
    if(!platform || !merchant) throw new Error('Awaiting reward balance transactions.');
    await db.query('select platform_ops.finish_reward_settlement($1,$2,$3,$4)',[id,transfer.id,platform.id,merchant.id]);
  } catch(error) {
    await db.query("update platform_ops.reward_settlements set last_error=$2,updated_at=clock_timestamp() where id=$1",[id,error instanceof Error?error.message.slice(0,200):'RewardSettlementReview']);
    throw error;
  } finally { await db.query('select pg_advisory_unlock(hashtextextended($1,0))',[`reward:${id}`]); }
}
