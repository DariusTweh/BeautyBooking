import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {Client} from 'pg';
import {checkoutParameters} from '../src/lib/stripe-sandbox/checkout.ts';
import {connectionStringWithoutSslOptions} from '../src/lib/postgres-tls.ts';
import {handleInbox} from '../src/lib/stripe-sandbox/provider-sync.ts';
import {settleSandboxReward,reconcileRewardUnwind} from '../src/lib/stripe-sandbox/reward-settlement.ts';
const uri=readFileSync('../favored-hosted-stripe-worker-uri','utf8').trim();
const db=new Client({connectionString:connectionStringWithoutSslOptions(uri),ssl:{ca:readFileSync('/Users/dariustweh/Downloads/prod-ca-2021.crt','utf8'),rejectUnauthorized:true}});
const merchant='acct_1UsRAIPVE00Wpbwl';
function api(args){const value=JSON.parse(execFileSync('stripe',args,{encoding:'utf8',stdio:['ignore','pipe','pipe']}));if(value.error)throw new Error(value.error.message);return value;}
function flags(value,path=''){return Object.entries(value).flatMap(([k,v])=>{const key=path?`${path}[${k}]`:k;return v!==null&&typeof v==='object'?flags(v,key):['-d',`${key}=${v}`];});}
await db.connect();
try {
 if(process.argv[2]==='--refund-late') {
   assert(['ch_3UsjTlPVE00Wpbwl0AK2Fe0m','ch_3UsjUPPVE00Wpbwl0RwUeC2J','ch_3UsjV1PVE00Wpbwl1CehP4Ui'].includes(process.argv[3]));
   const charge=(await db.query("select c.* from stripe_sandbox.charges c join stripe_sandbox.checkouts k on k.id=c.checkout_id join stripe_sandbox.snapshots s on s.id=k.snapshot_id where c.id=$1 and c.disposition='refund_due' and s.customer_id='5cfbedc5-0df5-4d68-a5bf-600840406d7b'",[process.argv[3]])).rows[0];
   assert(charge);assert.equal(api(['balance','retrieve','--stripe-account',merchant]).livemode,false);
   const provider=api(['charges','retrieve',charge.id,'--stripe-account',merchant]);assert.equal(provider.livemode,false);
   const refund=api(['refunds','create','--confirm','--stripe-account',merchant,'--charge',charge.id,'--amount',String(charge.gross),'--refund-application-fee','--idempotency',`synthetic-late-refund:${charge.id}`]);
   console.log(JSON.stringify({id:refund.id,amount:refund.amount,status:refund.status,charge:refund.charge}));
 } else if(['--reconcile','--settle','--unwind'].includes(process.argv[2])) {
   const names={paymentIntents:'payment_intents',balanceTransactions:'balance_transactions',applicationFees:'application_fees'};
   const adapter=new Proxy({}, {get:(_,resource)=>resource==='checkout'?{sessions:{retrieve:(id,params,opts)=>Promise.resolve(api(['checkout','sessions','retrieve',id,'--stripe-account',opts.stripeAccount]))}}:new Proxy({}, {get:(_,method)=>(...args)=>{
     const op=String(method);const res=names[resource]??resource;
     if(op==='listReversals')return Promise.resolve(api(['transfer_reversals','list',args[0],...flags(args[1]??{})]));
     const positional=typeof args[0]==='string'?[args[0]]:[];
     const params=['create','list'].includes(op)?args[0]:args[1]??{};
     const options=['create','list'].includes(op)?args[1]:args[2];
     const opts=options?.stripeAccount?['--stripe-account',options.stripeAccount]:[];
     const idempotent=options?.idempotencyKey?['--idempotency',options.idempotencyKey]:[];
     return Promise.resolve(api([res,op,...positional,...opts,...idempotent,...(op==='create'?['--confirm']:[]),...flags(params??{})]));
   }})});
   const config={platform:'acct_1PPZAoBVjclNS2jy',hosted:true,origin:'https://beauty-booking-staging-beta.vercel.app'};
   if(process.argv[2]==='--settle') await settleSandboxReward(db,adapter,config,process.argv[3]);
   else if(process.argv[2]==='--unwind') await reconcileRewardUnwind(db,adapter,config,process.argv[3]);
   else {
     const events=(await db.query("select * from stripe_sandbox.inbox where object_id=$1 and account_id=$2 and kind='checkout.session.completed'",[process.argv[3],merchant])).rows;
     assert.equal(events.length,1,'A real signed provider event must already be in the inbox');
     await handleInbox(db,adapter,config,events[0]);
     await db.query('update stripe_sandbox.inbox set processed_at=coalesce(processed_at,clock_timestamp()),last_error=null where id=$1',[events[0].id]);
   }
   console.log('Authoritative provider reconciliation completed');
   process.exitCode=0;
 } else {
 const id=process.argv[2]; assert.match(id,/^[a-f0-9-]{36}$/);
 const row=(await db.query(`select c.*,s.*,c.id as id,d.id as reward_settlement_id,route.merchant_account_id from stripe_sandbox.checkouts c
 join stripe_sandbox.snapshots s on s.id=c.snapshot_id join stripe_sandbox.payment_routes route on route.booking_id=s.booking_id
 left join platform_ops.reward_settlements d on d.checkout_id=c.id where c.id=$1`,[id])).rows[0];
 assert(row);assert.equal(row.merchant_account_id,merchant);
 const balance=api(['balance','retrieve','--stripe-account',merchant]);assert.equal(balance.livemode,false);
 let session=row.session_id?api(['checkout','sessions','retrieve',row.session_id,'--stripe-account',merchant]):api(['checkout','sessions','create','--confirm','--stripe-account',merchant,'--idempotency',`sandbox-checkout:${id}`,...flags(checkoutParameters(row,'https://beauty-booking-staging-beta.vercel.app'))]);
 assert.equal(session.livemode,false);assert.equal(session.amount_total,row.amount);
 await db.query("update stripe_sandbox.checkouts set session_id=coalesce(session_id,$2),status=case when status='creating' then 'open' else status end where id=$1",[id,session.id]);
 console.log(JSON.stringify({id:session.id,status:session.status,total:session.amount_total,url:session.url}));
 }
}finally{await db.end();}
