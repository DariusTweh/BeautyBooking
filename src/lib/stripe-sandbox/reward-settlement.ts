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

export function rewardReversalTarget(supplement: number, charge: number, refunded: number) {
  if (![supplement, charge, refunded].every(Number.isSafeInteger) || supplement < 0 || charge <= 0 ||
      refunded < 0 || refunded > charge) throw new Error('Invalid reward refund amounts.');
  return Number((2n * BigInt(supplement) * BigInt(refunded) + BigInt(charge)) / (2n * BigInt(charge)));
}

export async function reconcileRewardUnwind(db: Client, stripe: Stripe, config: SandboxConfig, id: string) {
  const lock = `reward:${id}`;
  const acquired = await one<{ok: boolean}>(db,'select pg_try_advisory_lock(hashtextextended($1,0)) as ok',[lock]);
  if (!acquired?.ok) return;
  try {
    const settlement = await one<{
      transfer_id: string | null; charge_id: string; merchant: string; state: string; supplement: number; customer_cents: number;
    }>(db,'select * from platform_ops.reward_settlements where id=$1',[id]);
    if (!settlement?.transfer_id || !['settled','review'].includes(settlement.state)) return;
    await assertSandboxPlatform(stripe,config);
    const merchantOptions = { stripeAccount: settlement.merchant };
    const charge = await stripe.charges.retrieve(settlement.charge_id,{},merchantOptions);
    assertTestObject(charge);
    if (charge.amount_captured !== settlement.customer_cents || charge.currency !== 'usd' ||
        (charge.application_fee_amount ?? 0) !== 0) throw new Error('Reward charge identity disagrees.');
    if (!charge.amount_refunded && !charge.disputed) return;
    if (charge.disputed) throw new Error('Reward charge dispute requires finance review.');

    const refunds = await stripe.refunds.list({charge: charge.id,limit:100},merchantOptions);
    const succeeded = refunds.data.filter(refund => refund.status === 'succeeded');
    const refunded = succeeded.reduce((total,refund) => total + refund.amount,0);
    if (refunds.has_more || succeeded.some(refund => !refund.balance_transaction) ||
        refunded !== charge.amount_refunded) throw new Error('Reward customer refund reconciliation is pending.');
    for (const refund of succeeded) {
      await syncRefund(db,stripe,config,refund,settlement.merchant);
    }

    const transfer = await stripe.transfers.retrieve(settlement.transfer_id);
    assertTestObject(transfer);
    if (transfer.amount !== settlement.supplement || transfer.currency !== 'usd' ||
        transfer.metadata.reward_settlement !== id || providerId(transfer.destination) !== settlement.merchant) {
      throw new Error('Reward transfer identity disagrees.');
    }
    const target = rewardReversalTarget(transfer.amount,charge.amount_captured,refunded);
    if (transfer.amount_reversed > target) throw new Error('Reward transfer exceeds the approved reversal allocation.');
    if (transfer.amount_reversed < target) {
      await assertSandboxPlatform(stripe,config);
      await stripe.transfers.createReversal(transfer.id,{
        amount:target-transfer.amount_reversed,
        metadata:{reward_settlement:id,cumulative_customer_refund:String(refunded)},
      },{idempotencyKey:`favored-reward-reversal:${id}:${transfer.amount_reversed}:${target}`});
    }

    const reversals = await stripe.transfers.listReversals(transfer.id,{limit:100});
    if (reversals.has_more || reversals.data.reduce((total,reversal) => total + reversal.amount,0) !== target) {
      throw new Error('Reward reversal reconciliation is pending.');
    }
    const platformTransactions: string[] = [];
    for (const reversal of reversals.data) {
      const cash = await syncCash(db,stripe,config,reversal.balance_transaction);
      const destination = providerId(reversal.destination_payment_refund);
      if (!cash || !destination) throw new Error('Reward reversal cash is pending.');
      const returned = await stripe.refunds.retrieve(destination,{},merchantOptions);
      const debit = await syncCash(db,stripe,config,returned.balance_transaction,settlement.merchant);
      if (!debit || cash.amount !== reversal.amount || debit.amount !== -reversal.amount) {
        throw new Error('Reward reversal balance entries disagree.');
      }
      platformTransactions.push(cash.id);
    }
    await db.query('select platform_ops.finish_cumulative_reward_unwind($1,$2,$3,$4,$5,$6,$7)',[
      id,refunded,platformTransactions,config.platform,reversals.data[0]?.id ?? null,succeeded[0]?.id ?? null,
      refunded === settlement.customer_cents && succeeded.every(refund => refund.metadata?.reward_settlement === id),
    ]);
  } catch (error) {
    await db.query("update platform_ops.reward_settlements set state='review',last_error=$2,updated_at=clock_timestamp() where id=$1 and state in ('settled','review')",
      [id,error instanceof Error ? error.message.slice(0,200) : 'RewardReversalReview']);
    throw error;
  } finally {
    await db.query('select pg_advisory_unlock(hashtextextended($1,0))',[lock]);
  }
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
