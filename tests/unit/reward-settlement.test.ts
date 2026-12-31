import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {Client} from 'pg';
import type Stripe from 'stripe';
import type {SandboxConfig} from '../../src/lib/stripe-sandbox/config.ts';
import {rewardReversalTarget,settleSandboxReward} from '../../src/lib/stripe-sandbox/reward-settlement.ts';
import {checkoutParameters} from '../../src/lib/stripe-sandbox/checkout.ts';
import type {CheckoutRow} from '../../src/lib/stripe-sandbox/store.ts';

test('reward Checkout collects 4799 with zero application fee and binds both provider objects',()=>{
 const row={id:'attempt',booking_id:'booking',reward_settlement_id:'reward',merchant_account_id:'acct_merchant',phase:'deposit',
  amount:4799,deposit:5000,protection:299,expires_at:new Date(Date.now()+600000),consent_at:new Date()} as CheckoutRow;
 const p=checkoutParameters(row,'https://example.test');
 assert.equal(p.payment_intent_data?.application_fee_amount,0);
 assert.equal(p.metadata?.reward_settlement,'reward');assert.equal(p.payment_intent_data?.metadata?.reward_settlement,'reward');
 assert.equal(p.line_items?.length,1);assert.equal(p.line_items?.[0].price_data?.unit_amount,4799);
});

test('live mode and unavailable platform cash cannot dispatch a reward transfer',async()=>{
 for(const live of [true,false]){
  let dispatched=0;
  const db={query:async(sql:string)=>({rows:sql.includes('pg_try')?[{ok:true}]:sql.startsWith('select *')?
   [{id:'reward',state:'captured',charge_id:'ch_test',merchant:'acct_merchant',started_at:null}]:[]})} as unknown as Client;
  const stripe={accounts:{retrieve:async()=>({id:'acct_platform'})},balance:{retrieve:async()=>({livemode:live,available:[{currency:'usd',amount:0}]})},
   charges:{retrieve:async()=>({livemode:false,amount_captured:4799,application_fee_amount:0,amount_refunded:0})},
   transfers:{create:async()=>{dispatched++;throw Error('Should not dispatch');}}} as unknown as Stripe;
  await assert.rejects(settleSandboxReward(db,stripe,{platform:'acct_platform'} as SandboxConfig,'reward'),
   live?/sandbox platform/:/Insufficient available/);
  assert.equal(dispatched,0);
 }
});

test('a repeated settled reward never creates a second transfer',async()=>{
 let dispatched=0;
 const db={query:async(sql:string)=>({rows:sql.includes('pg_try')?[{ok:true}]:sql.startsWith('select *')?
  [{id:'reward',state:'settled',charge_id:'ch_test',merchant:'acct_merchant',transfer_id:'tr_existing'}]:[]})} as unknown as Client;
 const stripe={accounts:{retrieve:async()=>({id:'acct_platform'})},balance:{retrieve:async()=>({livemode:false})},
  charges:{retrieve:async()=>({livemode:false,amount_captured:4799,application_fee_amount:0,amount_refunded:0})},
  transfers:{create:async()=>{dispatched++;}}} as unknown as Stripe;
 await settleSandboxReward(db,stripe,{platform:'acct_platform'} as SandboxConfig,'reward');assert.equal(dispatched,0);
});
test('partial refunds use a single cumulative rounding basis', () => {
  const first = rewardReversalTarget(201,4799,1000);
  const second = rewardReversalTarget(201,4799,1500);
  const final = rewardReversalTarget(201,4799,4799);
  assert.deepEqual([first,second-first,final-second],[42,21,138]);
  assert.equal(4799-1000+201-first,3958);
  assert.equal(rewardReversalTarget(201,4799,4798),201);
  assert.throws(() => rewardReversalTarget(201,4799,4800),/Invalid reward refund amounts/);
});
