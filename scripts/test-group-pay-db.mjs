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
      assert.equal((await one(db,"select group_pay.expire_deadlines() as count")).count,1);
      assert.equal((await one(db,"select state from group_pay.plans where quote_id=$1",[quote])).state,"review");
      assert.equal((await one(db,"select status from group_ops.reservations where quote_id=$1",[quote])).status,"released");
    });
    await t.test("a fully funded replacement confirms from carried payments and queues only excess refunds",async()=>{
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
      assert.equal((await one(db,"select state from group_pay.plans where quote_id=$1",[offered])).state,"confirmed");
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
      // Carried payments cover the replacement protection fee and every
      // retained guest's deposit before any additional checkout or refund.
      const funding=await db.query(`select o.phase,o.cents,group_pay.paid($1,o.guest_id,o.phase) as paid
        from group_pay.obligations o where o.quote_id=$2 and o.phase in ('deposit','protection')
        order by o.phase`,[seven,replacement]);
      assert.deepEqual(funding.rows,[
        ...Array.from({length:6},()=>({phase:"deposit",cents:5000,paid:5000})),
        {phase:"protection",cents:1299,paid:1999},
      ]);
      assert.equal((await one(db,"select state from group_pay.plans where quote_id=$1",[offered])).state,"superseded");
      assert.equal((await one(db,"select state from group_pay.plans where quote_id=$1",[replacement])).state,"confirmed");
      await db.query("update group_pay.plans set deadline=clock_timestamp()-interval '1 minute' where quote_id=$1",[replacement]);
      const completed=changed.guests.find(g=>g.requested).id;
      await db.query("insert into group_pay.completions(event_id,guest_id,quote_id,actor_id) values($1,$2,$3,$4)",
        [seven,completed,replacement,owner]);
      assert.equal((await one(db,`select count(*)::integer n from group_pay.allocations a
        join group_pay.checkouts ck on ck.id=(select checkout_id from group_pay.charges where id=a.charge_id)
        join group_ops.quote_items current_item on current_item.quote_id=$2 and current_item.guest_id=a.guest_id
        where a.event_id=$1 and a.guest_id=$3 and ck.quote_id<>$2`,[seven,replacement,completed])).n,1);
      await role(db,organizer);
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
