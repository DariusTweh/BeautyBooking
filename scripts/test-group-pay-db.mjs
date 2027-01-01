import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { connectLocalLedger } from "./payment-simulation-store.mjs";
import { one } from "../src/lib/stripe-sandbox/store.ts";
import { eligibleLots } from "../src/lib/stripe-sandbox/payouts.ts";
import { refundLateGroupCaptures } from "../src/lib/stripe-sandbox/group-release.ts";

const id=()=>randomUUID();
async function role(db,user,kind="authenticated") {
  await db.query("reset role");
  await db.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:user})]);
  await db.query(`set local role ${kind}`);
}
async function reject(db,callback,code) {
  await db.query("savepoint rejected");
  try {await assert.rejects(callback,{code});}
  finally {await db.query("rollback to savepoint rejected; release savepoint rejected");}
}
async function command(db,kind,data) {
  return (await one(db,"select public.group_write($1,$2) as value",[kind,{operation:id(),...data}])).value;
}
test("six-guest wedding has one fee, private split deposits, voluntary coverage and exact cents",async t=>{
  const db=await connectLocalLedger();
  const [owner,organizer,guest1,guest2,outsider]=Array.from({length:5},id);
  const slug=`e2-wedding-${owner.slice(0,8)}`;
  try {
    await db.query("begin");
    await db.query(`insert into auth.users(id,aud,role,email,email_confirmed_at)
      select u,'authenticated','authenticated',u::text||'@e2-fixture.example.test',now()
      from unnest($1::uuid[]) u`,[[owner,organizer,guest1,guest2,outsider]]);
    const {id:business}=await one(db,`insert into public.businesses(owner_id,slug,name,professional_name,city,region,timezone,visibility,status)
      values($1,$2,'E2 Wedding','Fixture Stylist','Des Moines','IA','UTC','public','published') returning id`,[owner,slug]);
    const {id:service}=await one(db,`insert into public.services(business_id,name,duration_minutes,buffer_minutes,labor_cents)
      values($1,'Wedding hair',50,10,15000) returning id`,[business]);
    await db.query("insert into public.availability_rules(business_id,weekday,opens,closes) select $1,w,480,1200 from generate_series(0,6) w",[business]);
    await db.query(`insert into stripe_sandbox.sellers(business_id,account_id,standard_after)
      values($1,$2,now())`,[business,`acct_E2${id().replaceAll("-","")}`]);
    const {start}=await one(db,"select to_char((now() at time zone 'UTC')::date+7,'YYYY-MM-DD')||'T10:00' start");
    await role(db,organizer);
    const event=(await command(db,"create",{slug,private:false,title:"Six-person wedding",occasion:"wedding",start,
      guests:Array.from({length:6},(_,i)=>({name:`Guest ${i+1}`,service}))})).id;
    await role(db,owner);
    const view=(await one(db,"select public.group_read('event',$1,false) as value",[event])).value;
    const quote=(await command(db,"offer",{id:event,revision:view.revision,start,terms:"Sandbox group quote",
      items:view.guests.map(g=>({guest:g.id,duration:50,buffer:10,labor:15000,materials:0}))})).quote;
    await role(db,organizer);
    await command(db,"accept",{id:event,quote});
    await db.query("reset role");
    const plan=await one(db,"select p.*,q.protection_cents,q.total_cents from group_pay.plans p join group_ops.quotes q on q.id=p.quote_id where p.event_id=$1",[event]);
    assert.equal(plan.state,"provisional");
    assert.deepEqual([plan.protection_cents,plan.total_cents],[1299,91299]);
    assert.equal((await one(db,"select sum(cents)::int n from group_pay.obligations where quote_id=$1",[quote])).n,91299);
    await t.test("organizer mode collects one deposit checkout, not six fees",async()=>{
      await role(db,organizer);
      const prepared=(await one(db,"select public.group_payment_prepare($1,'deposit') as value",[event])).value;
      assert.equal(prepared.cents,31299);
      const again=(await one(db,"select public.group_payment_prepare($1,'deposit') as value",[event])).value;
      assert.equal(again.id,prepared.id);
      await db.query("reset role");
      const lines=await db.query("select phase,cents from group_pay.checkout_lines where checkout_id=$1",[prepared.id]);
      assert.equal(lines.rows.filter(line=>line.phase==="protection").length,1);
      assert.equal(lines.rows.reduce((sum,line)=>sum+line.cents,0),31299);
      // Keep the pending attempt from constraining the split-mode exercise.
      await db.query("reset role");
      await db.query("update group_pay.checkouts set state='expired' where id=$1",[prepared.id]);
    });
    await role(db,organizer);
    await one(db,"select public.group_payment_configure($1,'guests')",[event]);
    await db.query("reset role");
    await db.query("update group_ops.guests set guest_user=case position when 1 then $2::uuid when 2 then $3::uuid else null end where event_id=$1",[event,guest1,guest2]);
    const guests=(await db.query("select id,position from group_ops.guests where event_id=$1 order by position",[event])).rows;
    await t.test("guest sees only own obligation and cannot pay another place",async()=>{
      await role(db,guest1);
      const view=(await one(db,"select public.group_payment_read($1) as value",[event])).value;
      assert.equal(view.guests.length,1);
      assert.equal(view.fee,null);
      const prepared=(await one(db,"select public.group_payment_prepare($1,'deposit') as value",[event])).value;
      assert.equal(prepared.cents,5000);
      await role(db,outsider);
      assert.equal((await one(db,"select public.group_payment_read($1) as value",[event])).value,null);
      await reject(db,()=>db.query("select public.group_payment_prepare($1,'deposit')",[event]),"42501");
      await reject(db,()=>db.query("select * from group_pay.allocations"),"42501");
      await db.query("reset role");
      await db.query("update group_pay.checkouts set session_id=$2,state='open' where id=$1",[prepared.id,`cs_test_${prepared.id.replaceAll("-","")}`]);
      const captured=await one(db,"select group_pay.apply_capture($1,$2,$3,$4,$5) as state",
        [prepared.id,`cs_test_${prepared.id.replaceAll("-","")}`,`pi_${prepared.id.replaceAll("-","")}`,`ch_${prepared.id.replaceAll("-","")}`,5000]);
      assert.equal(captured.state,"accepted");
      assert.equal((await one(db,"select group_pay.paid($1,$2,'deposit') as cents",[event,guests[0].id])).cents,5000);
      assert.equal((await one(db,"select group_pay.apply_capture($1,$2,$3,$4,$5) as state",
        [prepared.id,`cs_test_${prepared.id.replaceAll("-","")}`,`pi_${prepared.id.replaceAll("-","")}`,`ch_${prepared.id.replaceAll("-","")}`,5000])).state,"accepted");
    });
    await t.test("organizer must explicitly cover one unpaid place",async()=>{
      await role(db,organizer);
      const before=(await one(db,"select public.group_payment_prepare($1,'deposit') as value",[event])).value;
      assert.equal(before.cents,1299);
      await db.query("reset role");
      await db.query("update group_pay.checkouts set state='expired' where id=$1",[before.id]);
      await role(db,organizer);
      await one(db,"select public.group_payment_cover($1,$2,true)",[event,guests[2].id]);
      const after=(await one(db,"select public.group_payment_prepare($1,'deposit') as value",[event])).value;
      assert.equal(after.cents,6299);
      await db.query("reset role");
      await db.query("update group_pay.checkouts set session_id=$2,state='open' where id=$1",[after.id,`cs_test_${after.id.replaceAll("-","")}`]);
      assert.equal((await one(db,"select group_pay.apply_capture($1,$2,$3,$4,$5) as state",
        [after.id,`cs_test_${after.id.replaceAll("-","")}`,`pi_${after.id.replaceAll("-","")}`,`ch_${after.id.replaceAll("-","")}`,6299])).state,"accepted");
      assert.equal((await one(db,"select group_pay.paid($1,null,'protection') as cents",[event])).cents,1299);
      assert.equal((await one(db,"select group_pay.paid($1,$2,'deposit') as cents",[event,guests[2].id])).cents,5000);
      assert.equal((await one(db,"select state from group_pay.plans where quote_id=$1",[quote])).state,"provisional");
    });
    await t.test("an unpaid guest can cancel without erasing paid guest allocations",async()=>{
      await role(db,guest2);
      await command(db,"guest_cancel",{id:event});
      await db.query("reset role");
      assert.equal((await one(db,"select requested from group_ops.guests where id=$1",[guests[1].id])).requested,false);
      assert.equal((await one(db,"select group_pay.paid($1,$2,'deposit') as cents",[event,guests[0].id])).cents,5000);
      await db.query("update group_pay.plans set deadline=clock_timestamp()-interval '1 second' where quote_id=$1",[quote]);
      await db.query("select group_pay.expire_deadlines()");
      assert.equal((await one(db,"select state from group_pay.plans where quote_id=$1",[quote])).state,"review");
      assert.equal((await one(db,"select status from group_ops.reservations where quote_id=$1",[quote])).status,"released");
    });
    await t.test("seven guests receive the higher fee once on the immutable event quote",async()=>{
      const nextDay=start.slice(0,10);
      const later=new Date(Date.parse(`${nextDay}T00:00:00Z`)+86400000).toISOString().slice(0,10)+"T09:00";
      await role(db,organizer);
      const seven=(await command(db,"create",{slug,private:false,title:"Seven-person birthday",occasion:"birthday",start:later,
        guests:Array.from({length:7},(_,i)=>({name:`Guest ${i+1}`,service}))})).id;
      await role(db,owner);
      const current=(await one(db,"select public.group_read('event',$1,false) as value",[seven])).value;
      const offered=(await command(db,"offer",{id:seven,revision:current.revision,start:later,terms:"Sandbox tier fixture",
        items:current.guests.map(g=>({guest:g.id,duration:50,buffer:10,labor:15000,materials:0}))})).quote;
      await db.query("reset role");
      const quoteRow=await one(db,"select protection_cents,total_cents from group_ops.quotes where id=$1",[offered]);
      assert.deepEqual([quoteRow.protection_cents,quoteRow.total_cents],[1999,106999]);
      await role(db,organizer);
      await command(db,"accept",{id:seven,quote:offered});
      const checkout=(await one(db,"select public.group_payment_prepare($1,'deposit') as value",[seven])).value;
      assert.equal(checkout.cents,36999);
      await db.query("reset role");
      const session=`cs_test_${checkout.id.replaceAll("-","")}`;
      await db.query("update group_pay.checkouts set session_id=$2,state='open' where id=$1",[checkout.id,session]);
      await one(db,"select group_pay.apply_capture($1,$2,$3,$4,$5)",
        [checkout.id,session,`pi_${checkout.id.replaceAll("-","")}`,`ch_${checkout.id.replaceAll("-","")}`,36999]);
      await role(db,organizer);
      const before=(await one(db,"select public.group_read('event',$1,false) as value",[seven])).value;
      await command(db,"revise",{id:seven,revision:before.revision,start:later,
        guests:before.guests.filter(g=>g.requested).slice(0,6).map(g=>({id:g.id,name:g.name,service:g.service,intake:g.intake}))});
      await role(db,owner);
      const changed=(await one(db,"select public.group_read('event',$1,false) as value",[seven])).value;
      const replacement=(await command(db,"offer",{id:seven,revision:changed.revision,start:later,terms:"Reduced six guest quote",
        items:changed.guests.filter(g=>g.requested).map(g=>({guest:g.id,duration:50,buffer:10,labor:15000,materials:0}))})).quote;
      await role(db,organizer);
      await command(db,"accept",{id:seven,quote:replacement});
      await db.query("reset role");
      const adjustment=await db.query("select phase,cents,status from group_pay.refund_jobs where source_quote=$1 order by cents",[replacement]);
      assert.deepEqual(adjustment.rows.map(row=>[row.phase,row.cents,row.status]),[["protection",700,"queued"],["deposit",5000,"review"]]);
      assert.equal((await one(db,"select outcome from group_pay.cancellation_cases where event_id=$1 and guest_id is not null",[seven])).outcome,"guest_revision_review");
      assert.equal((await one(db,"select sum(cents)::integer n from group_pay.allocations where event_id=$1",[seven])).n,36999);
      assert.equal((await one(db,"select state from group_pay.plans where quote_id=$1",[replacement])).state,"confirmed");
      await db.query("update group_pay.plans set deadline=clock_timestamp()-interval '1 minute' where quote_id=$1",[replacement]);
      const completed=changed.guests.find(g=>g.requested).id;
      await db.query("insert into group_pay.completions(event_id,guest_id,quote_id,actor_id) values($1,$2,$3,$4)",
        [seven,completed,replacement,owner]);
      assert.equal((await one(db,`select count(*)::integer n from group_pay.allocations a
        join group_pay.checkouts ck on ck.id=(select checkout_id from group_pay.charges where id=a.charge_id)
        join group_ops.quote_items current_item on current_item.quote_id=$2 and current_item.guest_id=a.guest_id
        where a.event_id=$1 and a.guest_id=$3 and ck.quote_id<>$2`,[seven,replacement,completed])).n,1);
      await db.query("reset role");
      await db.query("update group_ops.guests set guest_user=$2 where id=$1",[completed,guest1]);
      await db.query("insert into group_pay.quote_consents(quote_id,guest_id,actor_id,authority) values($1,$2,$3,'self') on conflict do nothing",
        [replacement,completed,guest1]);
      await role(db,organizer);
      await one(db,"select public.group_payment_balance_sponsor($1,$2,10000,true)",[seven,completed]);
      const final=(await one(db,"select public.group_payment_prepare($1,'balance') as value",[seven])).value;
      assert.equal(final.cents,10000);
      await db.query("reset role");
      const finalSession=`cs_test_${final.id.replaceAll("-","")}`;
      await db.query("update group_pay.checkouts set session_id=$2,state='open' where id=$1",[final.id,finalSession]);
      assert.equal((await one(db,"select group_pay.apply_capture($1,$2,$3,$4,$5) as state",
        [final.id,finalSession,`pi_${final.id.replaceAll("-","")}`,`ch_${final.id.replaceAll("-","")}`,10000])).state,"accepted");
      const transferId=id(), payoutId=id();
      await db.query(`insert into group_pay.transfers(id,charge_id,guest_id,business_id,cents,provider_id,connected_available,status)
        values($1,$2,$3,$4,1000,$5,true,'submitted')`,
      [transferId,`ch_${final.id.replaceAll("-","")}`,completed,business,`tr_${transferId.replaceAll("-","")}`]);
      await db.query("insert into stripe_sandbox.jobs(id,operation,operation_key,input,status) values($1,'payout',$2,'{}','submitted')",
        [payoutId,`payout:${payoutId}`]);
      await db.query("insert into stripe_sandbox.payouts(job_id,business_id,gross,net,method,status) values($1,$2,1000,1000,'standard','paid')",
        [payoutId,business]);
      await db.query("insert into stripe_sandbox.group_payout_allocations values($1,$2,1000)",[payoutId,transferId]);
      assert.equal((await eligibleLots(db,business)).find(lot=>lot.job_id===transferId),undefined);
      await db.query("update stripe_sandbox.payouts set status='failed' where job_id=$1",[payoutId]);
      assert.equal((await eligibleLots(db,business)).find(lot=>lot.job_id===transferId)?.available,1000);
      await db.query("update group_pay.transfers set reversed_cents=200 where id=$1",[transferId]);
      assert.equal((await eligibleLots(db,business)).find(lot=>lot.job_id===transferId)?.available,800);
      const refund=await one(db,`insert into group_pay.refund_jobs(charge_id,cents,reason,source_quote,guest_id,phase,status)
        values($1,100,'approved_adjustment',$2,$3,'balance','queued') returning id`,
      [`ch_${final.id.replaceAll("-","")}`,replacement,completed]);
      await refundLateGroupCaptures(db,null,null);
      assert.equal((await one(db,"select status from group_pay.refund_jobs where id=$1",[refund.id])).status,"review");
    });
    await t.test("event cancellation queues one exact-cent refund per paid quote line",async()=>{
      await role(db,organizer);
      await command(db,"cancel",{id:event});
      await db.query("reset role");
      const jobs=await db.query("select charge_id,guest_id,phase,cents,status from group_pay.refund_jobs where source_quote=$1 order by charge_id,phase",[quote]);
      assert.equal(jobs.rows.length,3);
      assert.equal(jobs.rows.reduce((sum,item)=>sum+item.cents,0),11299);
      assert.deepEqual(jobs.rows.map(item=>item.cents).sort((a,b)=>a-b),[1299,5000,5000]);
      assert.ok(jobs.rows.every(item=>item.status==="queued"));
      assert.equal((await one(db,"select group_pay.queue_adjustments($1) as n",[event])).n,0);
      assert.equal((await one(db,"select count(*)::int n from group_pay.refund_jobs where source_quote=$1",[quote])).n,3);
    });
  } finally {await db.query("rollback");await db.end();}
});

test("V1 group pricing, consent and sponsorship reserve the original merchant obligations", async t => {
  const db = await connectLocalLedger();
  const [owner, organizer, adult, stranger, finance] = Array.from({length:5},id);
  const merchant=`acct_GroupV1${id().replaceAll("-","")}`;
  try {
    await db.query("begin");
    await db.query(`insert into auth.users(id,aud,role,email,email_confirmed_at)
      select u,'authenticated','authenticated',u::text||'@group-v1.example.test',now() from unnest($1::uuid[]) u`,
      [[owner,organizer,adult,stranger,finance]]);
    await db.query("insert into trust_ops.staff values($1,'finance')",[finance]);
    const slug=`group-v1-${owner.slice(0,8)}`;
    const business=(await one(db,`insert into public.businesses(owner_id,slug,name,professional_name,city,region,timezone,visibility,status)
      values($1,$2,'Group V1 fixture','Fixture Stylist','Des Moines','IA','UTC','public','published') returning id`,[owner,slug])).id;
    const service=(await one(db,`insert into public.services(business_id,name,duration_minutes,buffer_minutes,labor_cents)
      values($1,'Group braids',30,5,9000) returning id`,[business])).id;
    await db.query("insert into public.availability_rules(business_id,weekday,opens,closes) select $1,w,480,1200 from generate_series(0,6) w",[business]);
    await db.query("insert into stripe_sandbox.merchant_accounts(business_id,account_id) values($1,$2)",[business,merchant]);
    await db.query("insert into group_pay.direct_merchants values($1,$2)",[business,merchant]);
    const prices=await db.query("select group_pay.v1_fee(n) as fee from generate_series(1,11) n order by n");
    assert.deepEqual(prices.rows.map(x=>x.fee),[null,498,747,996,999,999,999,999,999,999,null]);
    const date=async day=>(await one(db,"select to_char((now() at time zone 'UTC')::date+$1::integer,'YYYY-MM-DD')||'T10:00' as start",[day])).start;
    async function create(count,day,missing=false){
      await role(db,organizer);
      const start=await date(day);
      return command(db,"create",{slug,private:false,title:"V1 wedding fixture",occasion:"wedding",start,
        guests:Array.from({length:count},(_,index)=>({name:`Guest ${index+1}`,service:missing&&index===0?"":service}))});
    }
    await t.test("accepts ten places and rejects eleven",async()=>{
      assert.ok((await create(10,15)).id);
      await reject(db,()=>create(11,16),"22023");
    });
    await t.test("drafts are private, recover incomplete details, reserve nothing and submit once",async()=>{
      const request=id();
      const payload={title:"Recover this request",occasion:"wedding",location:"",start:"",startOccurrence:"first",
        ready:"",readyOccurrence:"first",guests:[{id:"",name:"First place",service:"",intake:"",sponsor:true}]};
      const save=async(expected,submit)=>one(db,`select public.group_write_request_draft($1,false,$2,$3,$4,$5) as value`,
        [slug,request,expected,payload,submit]);
      await role(db,organizer);
      assert.equal((await save(0,false)).value.revision,1);
      const read=(await one(db,"select public.group_read_request_draft($1,false) as value",[slug])).value;
      assert.equal(read.payload.guests[0].sponsor,true);
      await reject(db,()=>save(0,false),"40001");
      await db.query("reset role");
      assert.equal((await one(db,"select count(*)::int as n from group_ops.events where id=$1",[request])).n,0);
      assert.equal((await one(db,"select count(*)::int as n from group_pay.checkouts where event_id=$1",[request])).n,0);
      await role(db,stranger);
      assert.equal((await one(db,"select public.group_read_request_draft($1,false) as value",[slug])).value,null);
      await reject(db,()=>save(1,false),"42501");
      await role(db,organizer);
      payload.start=await date(26);
      payload.guests.push({id:"",name:"Second place",service,intake:"",sponsor:false});
      assert.equal((await save(1,true)).value.submitted,request);
      assert.equal((await save(1,true)).value.submitted,request);
      assert.equal((await one(db,"select cardinality(public.group_read_sponsorship_intent($1)) as n",[request])).n,1);
      await role(db,adult);
      assert.equal((await one(db,"select cardinality(public.group_read_sponsorship_intent($1)) as n",[request])).n,0);
      await db.query("reset role");
      assert.equal((await one(db,"select count(*)::int as n from group_ops.events where id=$1",[request])).n,1);
    });
    await t.test("ten places span three dates and leave gaps open in the shared stylist calendar",async()=>{
      const {id:event}=await create(10,40);
      await db.query("reset role");
      const guests=(await db.query("select id from group_ops.guests where event_id=$1 order by position",[event])).rows;
      const dayNames=[];
      for(const day of [40,41,42]) dayNames.push((await date(day)).slice(0,10));
      const items=guests.map((guest,index)=>({guest:guest.id,day:dayNames[Math.floor(index/4)],time:"",duration:30,buffer:15,labor:9000,materials:0}));
      const operation=id();
      const invoke=async(publish,payload=items)=>(await one(db,`select public.group_schedule_quote($1,$2,1,$3,'Three-day fixture',$4) as value`,
        [event,operation,JSON.stringify(payload),publish])).value;
      await role(db,stranger);
      await reject(db,()=>invoke(false),"42501");
      await role(db,owner);
      const preview=await invoke(false);
      assert.equal(preview.schedule.length,10);
      assert.equal(preview.schedule[0].startsAt.slice(11,16),"08:00");
      assert.equal(preview.schedule[1].startsAt.slice(11,16),"08:45");
      await db.query("reset role");
      assert.equal((await one(db,"select count(*)::int as n from group_ops.reservations where event_id=$1",[event])).n,0);
      await role(db,owner);
      await reject(db,()=>invoke(true),"22023");
      const approved=items.map((item,index)=>({...item,time:preview.schedule[index].startsAt.slice(11,16)}));
      await reject(db,()=>invoke(true,approved.map((item,index)=>index===1?{...item,time:approved[0].time}:item)),"23P01");
      const {quote}=await invoke(true,approved);
      assert.equal((await invoke(true,approved)).quote,quote);
      await role(db,organizer);
      await command(db,"accept",{id:event,quote});
      await db.query("reset role");
      const reservations=(await db.query("select status,occupied from group_ops.reservations where quote_id=$1",[quote])).rows;
      assert.deepEqual(reservations.map(row=>row.status),["confirmed","confirmed","confirmed"]);
      const contested=await one(db,`select booking_engine.fits($1,tstzrange($2::timestamptz,$2::timestamptz+interval '15 minutes','[)'),null) as fits`,
        [business,preview.schedule[0].startsAt]);
      assert.equal(contested.fits,false);
      const gap=await one(db,`select booking_engine.fits($1,tstzrange($2::timestamptz,$2::timestamptz+interval '15 minutes','[)'),null) as fits`,
        [business,dayNames[0]+"T15:00:00Z"]);
      assert.equal(gap.fits,true);
      assert.equal((await one(db,"select protection_cents from group_ops.quotes where id=$1",[quote])).protection_cents,999);
      await role(db,organizer);
      for(const [index,guest] of guests.entries()){
        await db.query("select public.group_payment_attest($1,$2,$3)",[event,guest.id,index===0?"self":"guardian"]);
        await db.query("select public.group_payment_consent($1,$2,$3)",[event,quote,guest.id]);
      }
      const attempt=(await one(db,"select public.group_payment_prepare($1,'deposit') as value",[event])).value;
      const provider=attempt.id.replaceAll("-","");
      await db.query("reset role");
      await db.query("update group_pay.checkouts set state='open',session_id=$2 where id=$1",[attempt.id,`cs_test_${provider}`]);
      await role(db,organizer);
      await db.query("select public.group_cancel_represented_place($1,$2)",[event,guests[1].id]);
      await db.query("reset role");
      assert.equal((await one(db,"select expires_at<=clock_timestamp() as elapsed from group_pay.checkouts where id=$1",[attempt.id])).elapsed,true);
      const late=await one(db,"select group_pay.apply_capture($1,$2,$3,$4,$5) as state",
        [attempt.id,`cs_test_${provider}`,`pi_${provider}`,`ch_${provider}`,attempt.cents]);
      assert.equal(late.state,"refund_due");
      assert.equal((await one(db,"select count(*)::int as n from group_pay.allocations where charge_id=$1",[`ch_${provider}`])).n,0);

    });
    const event=(await create(2,12,true)).id;
    await db.query("reset role");
    const roster=(await db.query("select id from group_ops.guests where event_id=$1 order by position",[event])).rows;
    await role(db,organizer);
    const issueInvite = async (operation, email) => (await one(db, "select public.issue_group_email_invite($1) as invite",
      [{ id:event, guest:roster[0].id, operation, email }])).invite;
    const inviteOperation=id();
    const inviteAddress=adult+"@group-v1.example.test";
    const invite=(await issueInvite(inviteOperation,inviteAddress)).token;
    await t.test("quota pause suppresses invitation delivery while the secure link stays usable", async()=>{
      assert.equal((await issueInvite(inviteOperation,inviteAddress)).token,undefined);
      await role(db,stranger);
      await reject(db,()=>issueInvite(id(),"foreign@example.test"),"42501");
      await role(db,organizer);
      const replacement=id();
      const newInvite=(await issueInvite(replacement,inviteAddress)).token;
      assert.notEqual(newInvite,invite);
      await db.query("reset role");
      await db.query("update platform_ops.notification_outbox set created_at='1995-01-01' where dedupe_key=$1",
        ["group-invitation:"+replacement]);
      const claimed=(await db.query("select * from platform_ops.notification_claim(1)")).rows
        .find(item=>item.purpose==="group_invitation" && item.payload.invite_token===newInvite);
      assert.equal(claimed,undefined);
      const queued=await one(db,"select status,provider_id from platform_ops.notification_outbox where dedupe_key=$1",
        ["group-invitation:"+replacement]);
      assert.deepEqual(queued,{status:"queued",provider_id:null});
      const old=await one(db,"select status,payload from platform_ops.notification_outbox where dedupe_key=$1",
        ["group-invitation:"+inviteOperation]);
      assert.deepEqual(old,{status:"cancelled",payload:{}});
      assert.equal((await one(db,"select count(*)::int as count from platform_ops.group_invitation_envelopes where outbox_id=(select id from platform_ops.notification_outbox where dedupe_key=$1)",["group-invitation:"+replacement])).count,1);
      await role(db,adult);
      await reject(db,()=>command(db,"join",{token:invite}),"42501");
      await role(db,organizer);
    });
    const activeInvite=(await issueInvite(id(),inviteAddress)).token;
    await role(db,stranger);
    await reject(db,()=>command(db,"join",{token:activeInvite}),"42501");
    await role(db,adult);
    await command(db,"join",{token:activeInvite});
    await t.test("pending service selection follows the claimed place and is suppressed after selection",async()=>{
      await db.query("reset role");
      const pending=await one(db,`update platform_ops.notification_outbox set status='sending'
        where payload->>'guest_id'=$1 and payload->>'reminder_kind'='group_pending_selection' returning id,recipient`,[roster[0].id]);
      assert.equal(pending.recipient,adult);
      const allowed=async()=> (await one(db,"select platform_ops.reminder_send_allowed($1) as allowed",[pending.id])).allowed;
      assert.equal(await allowed(),true);
      await role(db,adult);
      await db.query("select public.group_select_service($1,$2,$3,$4)",[event,roster[0].id,service,id()]);
      await db.query("reset role");
      assert.equal(await allowed(),false);
    });
    await t.test("configured add-ons and private reference images stay scoped to the participant and stylist",async()=>{
      await db.query("reset role");
      const addon=(await one(db,`insert into public.service_add_ons(business_id,name,price_cents,duration_minutes)
        values($1,'Additional braid styling',500,10) returning id`,[business])).id;
      await db.query("update public.services set menu_details=$2 where id=$1",[service,
        {addonIds:[addon],size:"Small",length:"Waist length",preparation:"Wash before arrival."}]);
      await role(db,adult);
      const save=(additions)=>db.query("select public.group_save_service_intake($1,$2,$3,$4,$5,$6)",
        [event,roster[0].id,service,id(),additions,"Private color preference"]);
      await reject(db,()=>save([id()]),"22023");
      await save([addon]);
      await reject(db,()=>db.query("select public.group_write_reference($1,$2,'image/png','aW52YWxpZA==')",[event,roster[0].id]),"22023");
      const png="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jaj8AAAAASUVORK5CYII=";
      const upload=(file)=>db.query("select public.group_write_reference($1,$2,$3,$4)",[event,roster[0].id,file?"image/png":null,file]);
      const list=async()=> (await one(db,"select public.group_reference_options($1) as value",[event])).value;
      const read=async(ref)=> (await one(db,"select public.group_read_reference($1) as value",[ref])).value;
      await upload(png);
      const first=(await list())[0].reference;
      assert.equal((await read(first)).type,"image/png");
      await role(db,organizer);assert.equal(await read(first),null);
      await role(db,stranger);assert.equal(await read(first),null);
      await role(db,owner);assert.equal((await read(first)).type,"image/png");
      await role(db,adult);await upload(png);
      const second=(await list())[0].reference;
      assert.notEqual(first,second);assert.equal(await read(first),null);
      await upload(null);assert.equal(await read(second),null);
      await db.query("reset role");
      const snapshot=(await one(db,"select requested_service from group_ops.guests where id=$1",[roster[0].id])).requested_service;
      assert.deepEqual([snapshot.labor,snapshot.duration,snapshot.addOns[0].id,snapshot.size],[9500,40,addon,"Small"]);
    });
    await role(db,organizer);
    await reject(db,()=>db.query("select public.group_payment_attest($1,$2,'guardian')",[event,roster[0].id]),"42501");
    await db.query("select public.group_payment_attest($1,$2,'guardian')",[event,roster[1].id]);
    await role(db,owner);
    await db.query("select public.save_stylist_policy($1,$2,0,false)",[service,{detangled:true,materials:"Bring unscented braiding hair.",cancellation_hours:24,
      reschedule_hours:36,dropoff_hours:12,dropoff_instructions:"Bring the wig to the studio desk.",late_minutes:10}]);
    const policyVersion=(await one(db,"select public.save_stylist_policy($1,'{}',1,true) as version",[service])).version;
    const view=(await one(db,"select public.group_read('event',$1,false) as value",[event])).value;
    const quote=(await command(db,"offer",{id:event,revision:view.revision,start:await date(12),terms:"Fixture quote",
      items:roster.map(g=>({guest:g.id,duration:30,buffer:5,labor:9000,materials:0,prep:"Wash and dry hair."}))})).quote;
    await role(db,organizer);
    await command(db,"accept",{id:event,quote});
    await db.query("select public.group_payment_configure($1,'guests')",[event]);
    await db.query("select public.group_payment_sponsor($1,$2,2000,false,false)",[event,roster[0].id]);
    await db.query("select public.group_payment_sponsor($1,$2,null,true,true)",[event,roster[1].id]);
    await reject(db,()=>db.query("select public.group_payment_consent($1,$2,$3)",[event,quote,roster[0].id]),"42501");
    await db.query("select public.group_payment_consent($1,$2,$3)",[event,quote,roster[1].id]);
    await role(db,adult);
    await reject(db,()=>db.query("select public.group_payment_prepare($1,'deposit')",[event]),"22023");
    await db.query("select public.group_payment_consent($1,$2,$3)",[event,quote,roster[0].id]);
    await t.test("accepted consent suppresses the reminders for the adult and guardian",async()=>{
      await db.query("reset role");
      const rows=(await db.query(`update platform_ops.notification_outbox set status='sending'
        where payload->>'quote_id'=$1 and payload->>'reminder_kind'='group_pending_consent'
        returning id,recipient`,[quote])).rows;
      assert.deepEqual(new Set(rows.map(row=>row.recipient)),new Set([adult,organizer]));
      for(const row of rows) assert.equal((await one(db,"select platform_ops.reminder_send_allowed($1) as allowed",[row.id])).allowed,false);
      await role(db,adult);
    });
    await t.test("unopened group payment reminders use payer authority, deduplicate, and revalidate the schedule",async()=>{
      await db.query("reset role");
      await db.query("savepoint unopened_reminder");
      try {
        await db.query("update group_pay.plans set deadline=now()+interval '30 minutes' where quote_id=$1",[quote]);
        const schedule=()=>db.query("select platform_ops.schedule_group_obligation_reminders()");
        const notices=async()=> (await db.query(`select id,recipient,status from platform_ops.notification_outbox
          where purpose='group_payment_obligation' and payload->>'quote_id'=$1`,[quote])).rows;
        assert.equal((await one(db,"select count(*)::int as count from group_pay.checkouts where quote_id=$1",[quote])).count,0);
        await schedule();
        await schedule();
        const initial=await notices();
        assert.equal(initial.length,2);
        assert.deepEqual(new Set(initial.map(row=>row.recipient)),new Set([adult,organizer]));
        await db.query("update platform_ops.notification_outbox set status='sending' where id=any($1::uuid[])",[initial.map(row=>row.id)]);
        const allowed=async notice=> (await one(db,"select platform_ops.group_obligation_send_allowed($1) as allowed",[notice.id])).allowed;
        assert.equal(await allowed(initial[0]),true);
        await db.query("update group_pay.plans set deadline=now()+interval '45 minutes' where quote_id=$1",[quote]);
        for(const row of initial) assert.equal(await allowed(row),false);
        await schedule();
        const replacements=(await notices()).filter(row=>row.status==="queued");
        assert.equal(replacements.length,2);
        await db.query("update platform_ops.notification_outbox set status='sending' where id=any($1::uuid[])",[replacements.map(row=>row.id)]);
        await db.query("update group_ops.events set status='cancelled' where id=$1",[event]);
        for(const row of replacements) assert.equal(await allowed(row),false);
      } finally {
        await db.query("rollback to savepoint unopened_reminder");
        await role(db,adult);
      }
    });
    await t.test("accepted group protection history scopes evidence to the participant or representative", async()=>{
      const history=async()=> (await one(db,"select public.group_accepted_policy_history($1) as rows",[event])).rows;
      assert.deepEqual((await history()).map(row=>[row.guest,row.authority]),[[roster[0].id,"self"]]);
      await role(db,organizer);
      assert.deepEqual((await history()).map(row=>[row.guest,row.authority]),[[roster[1].id,"guardian"]]);
      await role(db,stranger);
      assert.deepEqual(await history(),[]);
      await role(db,owner);
      assert.equal((await history()).length,2);
      await role(db,adult);
    });
    await t.test("group policy snapshots distinguish guardian consent, participant acceptance and sponsorship",async()=>{
      const read=async()=> (await one(db,"select public.group_policy_evidence($1) as rows",[event])).rows;
      const [participant]=await read();
      assert.equal(participant.guest,roster[0].id);
      assert.equal(participant.policy.service_policy_version,policyVersion);
      assert.ok(participant.acceptedAt);
      await role(db,organizer);
      const [guardian]=await read();
      assert.equal(guardian.guest,roster[1].id);
      assert.ok(guardian.acceptedAt);
      await role(db,stranger);
      assert.deepEqual(await read(),[]);
      await role(db,owner);
      assert.equal((await read()).length,2);
      await db.query("select public.save_stylist_policy($1,$2,0,false)",[service,{materials:"Updated for future quotes."}]);
      await db.query("select public.save_stylist_policy($1,'{}',1,true)",[service]);
      assert.ok((await read()).every(row=>row.policy.materials==="Bring unscented braiding hair."));
    });
    async function prepare(user) {
      await role(db,user);
      return (await one(db,"select public.group_payment_prepare($1,'deposit') as value",[event])).value;
    }
    async function apply(attempt) {
      await db.query("reset role");
      const ref=attempt.id.replaceAll("-","");
      await db.query("update group_pay.checkouts set state='open',session_id=$2 where id=$1",[attempt.id,`cs_test_${ref}`]);
      const job=await one(db,`update platform_ops.notification_outbox o set status='sending'
        from group_pay.checkouts k where k.id=$1 and o.payload->>'checkout_id'=k.id::text
        and o.payload->>'reminder_kind'='group_pending_payment' returning o.id, o.recipient,k.payer_id`,[attempt.id]);
      assert.equal(job.recipient,job.payer_id);
      const allowed=async()=> (await one(db,"select platform_ops.reminder_send_allowed($1) as allowed",[job.id])).allowed;
      assert.equal(await allowed(),true);
      const query=()=>one(db,"select group_pay.apply_capture($1,$2,$3,$4,$5) as disposition",
        [attempt.id,`cs_test_${ref}`,`pi_${ref}`,`ch_${ref}`,attempt.cents]);
      assert.equal((await query()).disposition,"accepted");
      assert.equal((await query()).disposition,"accepted");
      assert.equal(await allowed(),false);
    }
    await t.test("an organizer can pay their own place in independent mode without covering another adult",async()=>{
      await db.query("reset role");
      await db.query("savepoint organizer_own_checkout");
      try {
        await db.query("delete from group_pay.coverage where event_id=$1",[event]);
        await db.query("update group_pay.representatives set authority='self' where event_id=$1 and guest_id=$2",[event,roster[1].id]);
        const own=await prepare(organizer);
        assert.equal(own.cents,5249);
        await db.query("reset role");
        const lines=await db.query("select guest_id from group_pay.checkout_lines where checkout_id=$1",[own.id]);
        assert.deepEqual(lines.rows,[{guest_id:roster[1].id}]);
      } finally {
        await db.query("rollback to savepoint organizer_own_checkout");
      }
    });
    await t.test("payer authority stays separate from consent and in-flight sponsorship excludes a competing payer",async()=>{
      const sponsor=await prepare(organizer);
      assert.equal(sponsor.cents,7249);
      assert.equal((await prepare(organizer)).id,sponsor.id);
      await role(db,adult);
      await reject(db,()=>db.query("select public.group_payment_prepare($1,'deposit')",[event]),"22023");
      await apply(sponsor);
      assert.equal((await one(db,"select state from group_pay.plans where quote_id=$1",[quote])).state,"provisional");
      const remainder=await prepare(adult);
      assert.equal(remainder.cents,3249);
      const own=(await one(db,"select public.group_payment_read($1) as value",[event])).value;
      assert.equal(own.guests.length,1);
      assert.equal(own.guests[0].bookingFee,249);
      await apply(remainder);
      const plan=await one(db,`select p.state,q.merchant_account_id,q.protection_cents,q.acquisition_cents from group_pay.plans p
        join group_ops.quotes q on q.id=p.quote_id where q.id=$1`,[quote]);
      assert.deepEqual(plan,{state:"confirmed",merchant_account_id:merchant,protection_cents:498,acquisition_cents:0});
      const ledger=await one(db,`select sum(cents)::int as principal,sum(booking_fee_cents)::int as fee,
        count(distinct payer_id)::int as payers from group_pay.allocations where event_id=$1`,[event]);
      assert.deepEqual(ledger,{principal:10000,fee:498,payers:2});
      assert.equal((await one(db,`select count(*)::int as n from platform_ops.notification_outbox
        where payload->>'group_event_id'=$1 and purpose='confirmation'`,[event])).n,3);
      assert.equal((await one(db,`select count(*)::int as n from platform_ops.notification_outbox
        where payload->>'group_event_id'=$1 and payload->>'reminder_kind'='group_preparation'`,[event])).n,2);
    });
    await t.test("group chargeback download includes only the original payer’s charged places",async()=>{
      const attempt=await one(db,`select c.id,c.cents from group_pay.charges c
        join group_pay.checkouts k on k.id=c.checkout_id where k.quote_id=$1 and k.payer_id=$2`,[quote,adult]);
      const dispute="dp_"+id().replaceAll("-","");
      await db.query("insert into group_pay.disputes(id,charge_id,cents,status,reason,response_due_at) values($1,$2,$3,'needs_response','general',now()+interval '1 day')",
        [dispute,attempt.id,attempt.cents]);
      const evidence=async()=> (await one(db,"select public.export_chargeback_evidence($1) as packet",[dispute])).packet;
      await role(db,adult);
      await reject(db,evidence,"42501");
      await role(db,finance);
      const { record }=await one(db,"select public.favored_hq_operations('group',$1) as record",[event]);
      assert.equal(record["captured cents"],10498);
      assert.equal(record["refunded cents"],0);
      const packet=await evidence();
      assert.equal(packet.originalPayer,adult);
      assert.equal(packet.merchant,merchant);
      assert.equal(packet.originalQuote,quote);
      assert.deepEqual(packet.places.map(place=>place.place),[roster[0].id]);
      assert.ok(packet.places[0].policy);
      assert.ok(packet.responseDueAt);
      await db.query("reset role");
      await db.query("delete from group_pay.disputes where id=$1",[dispute]);
    });
    await t.test("group reminders use frozen terms, each place's time and the consenting recipient",async()=>{
      const notices=(await db.query(`select o.recipient,o.payload->>'reminder_kind' as kind,
        o.payload->>'reminder_text' as body,(o.payload->>'deadline')::timestamptz as deadline,i.starts_at
        from platform_ops.notification_outbox o
        join group_ops.quote_items i on i.quote_id=$2 and i.guest_id::text=o.payload->>'guest_id'
        where o.payload->>'group_event_id'=$1 and o.purpose='appointment_reminder' and o.payload ? 'deadline'`,[event,quote])).rows;
      const leads={group_preparation:0,group_cancellation:24,group_rescheduling:36,group_dropoff:12,group_arrival:0};
      assert.equal(notices.length,10);
      for(const [user,group] of [[adult,notices.filter(n=>n.recipient===adult)],[organizer,notices.filter(n=>n.recipient===organizer)]]) {
        assert.equal(group.length,5,user);
        for(const n of group) assert.equal((n.starts_at-n.deadline)/3600000,leads[n.kind]);
        assert.match(group.find(n=>n.kind==="group_preparation").body,/Bring unscented braiding hair/);
        assert.match(group.find(n=>n.kind==="group_dropoff").body,/studio desk/);
      }
      const labels=await one(db,`select platform_ops.group_notice_time('2027-11-07 06:30+00','America/Chicago') as first,
        platform_ops.group_notice_time('2027-11-07 07:30+00','America/Chicago') as second`);
      assert.match(labels.first,/01:30 AM.*UTC-05:00/);
      assert.match(labels.second,/01:30 AM.*UTC-06:00/);
    });
    await t.test("paid amendment consent is scoped and leaves the accepted quote and charge intact",async()=>{
      const op=id();
      const terms=[event,roster[0].id,op,10500,45,await date(21),"first","Extend service time."];
      const propose=()=>one(db,`select public.group_propose_paid_amendment($1,$2,$3,$4,$5,$6,$7,$8) as proposal`,terms);
      await role(db,stranger);
      await reject(db,propose,"42501");
      await role(db,owner);
      assert.equal((await propose()).proposal,op);
      assert.equal((await propose()).proposal,op);
      await role(db,organizer);
      assert.deepEqual((await one(db,"select public.group_read_paid_amendments($1) as list",[event])).list,[]);
      await reject(db,()=>db.query("select public.group_decide_paid_amendment($1,$2,true)",[event,op]),"42501");
      await role(db,adult);
      await db.query("select public.group_decide_paid_amendment($1,$2,true)",[event,op]);
      const [view]=(await one(db,"select public.group_read_paid_amendments($1) as list",[event])).list;
      assert.equal(view.decision,"accepted");
      assert.equal(view.oldPrice,9000);
      assert.equal(view.newPrice,10500);
      await db.query("reset role");
      assert.equal((await one(db,"select accepted_quote from group_ops.events where id=$1",[event])).accepted_quote,quote);
      assert.equal((await one(db,"select count(*)::int n from group_pay.checkouts where event_id=$1",[event])).n,2);
    });
    await t.test("a timely group-policy cancellation queues each original payer and waits for merchant funds",async()=>{
      await db.query("reset role");
      const claimed=(await one(db,`update platform_ops.notification_outbox set status='sending'
        where recipient=$1 and payload->>'quote_id'=$2 and payload->>'reminder_kind'='group_dropoff' returning id`,[adult,quote])).id;
      await role(db,adult);
      await command(db,"guest_cancel",{id:event});
      await db.query("reset role");
      assert.equal((await one(db,"select platform_ops.reminder_send_allowed($1) as allowed",[claimed])).allowed,false);
      const calendar = await db.query(`select g.position,exists(
        select from group_ops.reservations r where r.quote_id=i.quote_id and r.status='confirmed'
          and r.occupied @> tstzrange(i.starts_at,i.ends_at+make_interval(mins=>i.buffer_minutes),'[)')
      ) as held from group_ops.quote_items i join group_ops.guests g on g.id=i.guest_id
      where i.quote_id=$1 order by g.position`,[quote]);
      assert.deepEqual(calendar.rows.map(place=>place.held),[false,true]);

      assert.equal((await one(db,`select count(*)::int as n from platform_ops.notification_outbox
        where recipient=$1 and payload->>'quote_id'=$2 and status='cancelled' and payload ? 'deadline'`,[adult,quote])).n,5);
      assert.equal((await one(db,`select count(*)::int as n from platform_ops.notification_outbox
        where recipient=$1 and payload->>'quote_id'=$2 and status='queued' and payload ? 'deadline'`,[organizer,quote])).n,5);
      const jobs=(await db.query(`select j.*,k.payer_id,c.cents as gross from group_pay.refund_jobs j
        join group_pay.charges c on c.id=j.charge_id join group_pay.checkouts k on k.id=c.checkout_id
        where j.source_quote=$1 order by j.cents`,[quote])).rows;
      assert.deepEqual(jobs.map(job=>[job.cents,job.payer_id]),[[2000,organizer],[3249,adult]]);
      const fees = new Map();
      for (const job of jobs) if (job.allocation_fee_cents) {
        const ref = `fee_${id().replaceAll("-","")}`;
        await db.query("insert into group_pay.application_fees values($1,$2,$3,$4,0)",
          [ref,job.charge_id,merchant,job.allocation_fee_cents]);
        fees.set(ref,{ id:ref,amount:job.allocation_fee_cents,amount_refunded:0,currency:"usd",livemode:false,
          account:merchant,charge:job.charge_id,refunds:[] });
      }
      assert.ok(jobs.every(job=>job.policy_authorized && job.finance_review_id===null));
      for (const job of jobs) {
        assert.equal((await one(db,"select group_pay.direct_refund_approved($1) as approved",[job.id])).approved,true);
      }
      let funds=0;
      const refunds=new Map();
      const original=new Map(jobs.map(job=>[job.charge_id,{
        id:job.charge_id,currency:"usd",livemode:false,paid:true,captured:true,disputed:false,
        amount_captured:job.gross,amount_refunded:0,
      }]));
      const scope=options=>assert.equal(options.stripeAccount,merchant);
      const provider={
        charges:{retrieve:async(charge,_,options)=>{scope(options);return original.get(charge);}},
        balance:{retrieve:async(_,options)=>{scope(options);return {livemode:false,available:[{currency:"usd",source_types:{card:funds}}]};}},
        applicationFees:{
          retrieve:async(fee)=>fees.get(fee),
          listRefunds:async function* (fee){yield* fees.get(fee).refunds;},
          createRefund:async(fee,input)=>{
            const original=fees.get(fee);
            const refund={...input,id:"fr_"+id().replaceAll("-",""),currency:"usd",fee};
            original.amount_refunded+=input.amount;
            original.refunds.push(refund);
            return refund;
          },
        },
        refunds:{
          list:async function* ({charge},options){scope(options);yield* [...refunds.values()].filter(item=>item.charge===charge);},
          create:async(input,options)=>{
            scope(options);assert.equal(input.refund_application_fee,false);
            const refund={...input,id:"re_"+id().replaceAll("-",""),currency:"usd",status:"succeeded"};
            refunds.set(refund.id,refund);
            original.get(input.charge).amount_refunded=input.amount;
            return refund;
          },
          retrieve:async(refund,_,options)=>{scope(options);return refunds.get(refund);},
        },
      };
      await refundLateGroupCaptures(db,provider,{platform:"acct_FixturePlatform"});
      assert.equal(refunds.size,0);
      assert.equal((await one(db,`select count(*)::int n from group_pay.refund_jobs
        where source_quote=$1 and started_at is null and last_error='SandboxMerchantRefundUnfunded'`,[quote])).n,2);
      await db.query("update group_pay.refund_jobs set next_attempt_at=now() where source_quote=$1",[quote]);
      funds=6000;
      await refundLateGroupCaptures(db,provider,{platform:"acct_FixturePlatform"});
      await refundLateGroupCaptures(db,provider,{platform:"acct_FixturePlatform"});
      assert.equal(refunds.size,2);
      assert.deepEqual([...fees.values()].map(fee=>[fee.refunds.length,fee.amount_refunded]),[[1,249]]);
      await role(db,adult);
      const view=(await one(db,"select public.group_payment_read($1) as value",[event])).value;
      assert.equal(view.cases[0].status,"refunded");
    });
    await t.test("only the stylist can complete a place and the sponsored balance has zero fee",async()=>{
      await role(db,adult);
      await reject(db,()=>db.query("select public.group_payment_complete($1,$2)",[event,roster[1].id]),"42501");
      await reject(db,()=>db.query("select group_pay.complete_place_at($1,$2,now()+interval '60 days')",[event,roster[1].id]),"42501");
      await role(db,owner);
      await reject(db,()=>db.query("select public.group_payment_complete($1,$2)",[event,roster[1].id]),"42501");
      await db.query("reset role");
      await db.query(`select group_pay.complete_place_at($1,$2,i.ends_at+interval '1 second') from group_ops.quote_items i
        where i.quote_id=$3 and i.guest_id=$2`,[event,roster[1].id,quote]);
      assert.equal((await one(db,"select status from group_ops.events where id=$1",[event])).status,"completed");
      await role(db,organizer);
      await db.query("select public.group_payment_balance_sponsor($1,$2,4000,true)",[event,roster[1].id]);
      await db.query("reset role");
      await db.query("savepoint unopened_balance");
      try {
        await db.query("update group_pay.completions set completed_at=now()-interval '2 days' where event_id=$1",[event]);
        await db.query("select platform_ops.schedule_group_obligation_reminders()");
        const rows=(await db.query(`update platform_ops.notification_outbox set status='sending'
          where purpose='group_payment_obligation' and payload->>'quote_id'=$1 and payload->>'phase'='balance'
          returning id,recipient`,[quote])).rows;
        assert.equal(rows.length,1);
        assert.equal(rows[0].recipient,organizer);
        assert.equal((await one(db,"select platform_ops.group_obligation_send_allowed($1) as allowed",[rows[0].id])).allowed,true);
      } finally {
        await db.query("rollback to savepoint unopened_balance");
      }
      await db.query("update group_ops.guests set guest_user=$2 where id=$1",[roster[1].id,stranger]);
      await role(db,organizer);
      await db.query("select public.group_payment_balance_sponsor($1,$2,4000,false)",[event,roster[1].id]);
      await reject(db,()=>db.query("select public.group_payment_prepare($1,'balance')",[event]),"22023");
      await role(db,stranger);
      const participantBalance=(await one(db,"select public.group_payment_prepare($1,'balance') as value",[event])).value;
      assert.equal(participantBalance.cents,4000);
      await db.query("reset role");
      assert.equal((await one(db,"select sum(booking_fee_cents)::int as fee from group_pay.checkout_lines where checkout_id=$1",[participantBalance.id])).fee,0);
      await db.query("update group_pay.checkouts set state='expired' where id=$1",[participantBalance.id]);
      await role(db,organizer);
      await db.query("select public.group_payment_balance_sponsor($1,$2,2000,true)",[event,roster[1].id]);
      const sponsored=(await one(db,"select public.group_payment_prepare($1,'balance') as value",[event])).value;
      assert.equal(sponsored.cents,2000);
      await db.query("reset role");
      const provider=`${sponsored.id.replaceAll('-','')}`;
      await db.query("update group_pay.checkouts set session_id=$2,state='open' where id=$1",[sponsored.id,`cs_test_${provider}`]);
      assert.equal((await one(db,"select group_pay.apply_capture($1,$2,$3,$4,$5) as state",
        [sponsored.id,`cs_test_${provider}`,`pi_${provider}`,`ch_${provider}`,2000])).state,"accepted");
      await role(db,stranger);
      const remainder=(await one(db,"select public.group_payment_prepare($1,'balance') as value",[event])).value;
      assert.equal(remainder.cents,2000);
      await db.query("reset role");
      assert.equal((await one(db,"select sum(booking_fee_cents)::int as fee from group_pay.checkout_lines where checkout_id=$1",[remainder.id])).fee,0);
    });
  } finally {
    await db.query("rollback");
    await db.end();
  }
});
