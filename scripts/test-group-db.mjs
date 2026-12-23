import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { connectLocalLedger } from "./payment-simulation-store.mjs";
import { one } from "../src/lib/stripe-sandbox/store.ts";

async function identity(db, user, role="authenticated") {
  await db.query("reset role");
  await db.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:user})]);
  await db.query(`set local role ${role}`);
}
async function reject(db, run, code) {
  await db.query("savepoint denied");
  try { await assert.rejects(run,{code}); }
  finally { await db.query("rollback to savepoint denied; release savepoint denied"); }
}
const invoke = async (db,command,data) =>
  (await one(db,"select public.group_write($1,$2) as data",[command,{operation:randomUUID(),...data}])).data;
const view = async (db,scope,target=null,privateLink=false) =>
  (await one(db,"select public.group_read($1,$2,$3) as data",[scope,target,privateLink])).data;
const plusMinutes = (date,minutes)=> new Date(Date.parse(date)+minutes*60000).toISOString();

test("single-business events preserve agreements, sequential capacity and privacy", async t=>{
 const db=await connectLocalLedger();
 const [owner, organizer, customer, guest, outsider]=Array.from({length:5},()=>randomUUID());
 const slug=`e1-fixture-${owner.slice(0,8)}`;
 let business, service, event, quote, revision, member, guestLink, nextQuote;
 const email=id=>`${id}@e1-fixture.example.test`;
 try {
  await db.query("begin");
  await db.query(`insert into auth.users(id,aud,role,email,email_confirmed_at) select u,'authenticated','authenticated',
    u::text||'@e1-fixture.example.test',now() from unnest($1::uuid[]) u`,[[owner,organizer,customer,guest,outsider]]);
  ({id:business}=await one(db,`insert into public.businesses(owner_id,slug,name,professional_name,city,region,timezone,visibility,status)
    values($1,$2,'E1 Fixture','Fixture Stylist','Des Moines','IA','UTC','public','published') returning id`,[owner,slug]));
  ({id:service}=await one(db,`insert into public.services(business_id,name,duration_minutes,buffer_minutes,labor_cents)
    values($1,'Event styling',50,10,15000) returning id`,[business]));
  await db.query(`insert into public.availability_rules(business_id,weekday,opens,closes)
    select $1,w,8*60,20*60 from generate_series(0,6) w`,[business]);
  const {start,day}=await one(db,`select to_char((now() at time zone 'UTC')::date+3,'YYYY-MM-DD') as day,
   to_char((now() at time zone 'UTC')::date+3,'YYYY-MM-DD')||'T10:00' start`);
  const make=(a=0,n=6)=>Array.from({length:n},(_,i)=>({name:`Guest ${i+a+1}`,service,intake:`Organizer requirement ${i+1}`}));
  const makeQuote=(roster,amount=15000)=>roster.filter(g=>g.requested).map(g=>({guest:g.id,duration:50,buffer:10,labor:amount,materials:0,prep:"Arrive with washed hair"}));
  const propose=(input)=>invoke(db,"offer",{id:event,revision,start,terms:"No payment collected",items:input});
  const solo=async (startAt,id=randomUUID())=>{
    await identity(db,customer);
    await db.query("select public.booking_request_create($1,$2,$3,$4,'',false)",[id,slug,service,startAt]);
    return id;
  };

  await t.test("public entry requires a confirmed account and roster services stay in the business",async()=>{
    await identity(db,null,"anon");
    await reject(db,()=>view(db,"menu",slug),"42501");
    await identity(db,organizer);
    assert.equal((await view(db,"menu",slug)).services[0].id,service);
    await reject(db,()=>invoke(db,"create",{slug,private:false,start,title:"Wedding",occasion:"wedding",guests:
      [...make(0,1),{name:"Wrong business",service:randomUUID()}]}),"22023");
    const operation=randomUUID();
    const payload={operation,slug,private:false,start,ready:day+"T16:00",title:"Wedding",occasion:"wedding",guests:make()};
    event=(await invoke(db,"create",payload)).id;
    assert.equal((await invoke(db,"create",payload)).id,event);
    assert.equal((await view(db,"event",event)).guests.length,6);
    await identity(db,outsider);
    assert.equal(await view(db,"event",event),null);
    await reject(db,()=>db.query("select * from group_ops.guests"),"42501");
    await reject(db,()=>invoke(db,"accept",{id:event,quote:randomUUID()}),"42501");
  });

  await t.test("one held group blocks solo bookings, honors buffer and generates exact cents",async()=>{
    const individual=await solo(day+"T10:30:00Z");
    await identity(db,owner);
    const eventView=await view(db,"event",event);
    revision=eventView.revision;
    const preview=await propose(makeQuote(eventView.guests));
    quote=preview.quote;
    assert.ok(quote);
    const offer=(await view(db,"event",event)).offered;
    assert.deepEqual([offer.items.length,offer.labor,offer.protection,offer.total,offer.acquisition],[6,90000,1299,91299,0]);
    for(let i=1;i<offer.items.length;i++) assert.equal(Date.parse(offer.items[i].start),Date.parse(plusMinutes(offer.items[i-1].end,10)));
    assert.equal(Date.parse(offer.items[5].end),Date.parse(day+"T15:50:00Z"));
    await reject(db,()=>db.query("select public.booking_quote_offer($1,$2,$3,20,2000,0,false)",
      [individual,randomUUID(),day+"T10:30:00Z"]),"23P01");
    const slots=(await db.query("select * from public.booking_slots($1,$2,$3,false)",[slug,service,day])).rows;
    assert.ok(!slots.some(slot=>slot.starts_at.toISOString()===day+"T15:45:00.000Z"));
    assert.ok(slots.some(slot=>slot.starts_at.toISOString()===day+"T16:00:00.000Z"));
    await identity(db,organizer);
    await invoke(db,"accept",{id:event,quote});
  });

  await t.test("invites are recipient-bound and guests see only their own price and intake",async()=>{
    let page=await view(db,"event",event);
    member=page.guests[0].id;
    const old=(await invoke(db,"invite",{id:event,guest:member,email:email(guest)})).token;
    await invoke(db,"revoke_invite",{id:event,guest:member});
    guestLink=(await invoke(db,"invite",{id:event,guest:member,email:email(guest)})).token;
    await identity(db,guest);
    await reject(db,()=>invoke(db,"join",{token:old}),"42501");
    await identity(db,outsider);
    await reject(db,()=>invoke(db,"join",{token:guestLink}),"42501");
    await identity(db,guest);
    await invoke(db,"join",{token:guestLink});
    await invoke(db,"join",{token:guestLink});
    await invoke(db,"guest_intake",{id:event,body:"Guest private allergies note"});
    page=await view(db,"event",event);
    assert.equal(page.accepted.items.length,1);
    assert.equal(page.accepted.items[0].labor,15000);
    assert.equal("total" in page.accepted,false);
    assert.equal("guests" in page,false);
    assert.equal("history" in page,false);
    assert.ok(!JSON.stringify(page).includes("Organizer requirement"));
    await reject(db,()=>invoke(db,"cancel",{id:event}),"42501");
    await identity(db,organizer);
    assert.doesNotMatch(JSON.stringify(await view(db,"event",event)),/Guest private allergies note/);
    await identity(db,owner);
    assert.match(JSON.stringify(await view(db,"event",event)),/Guest private allergies note/);
  });

  await t.test("guest cancellation and roster changes need fresh consent and cannot rewrite the original",async()=>{
    await identity(db,guest);
    await invoke(db,"guest_cancel",{id:event});
    await identity(db,organizer);
    const before=await view(db,"event",event);
    assert.equal(before.accepted.items.length,6);
    assert.equal(before.guests.find(g=>g.id===member).cancelRequested,true);
    const retained=before.guests.filter(g=>g.requested).slice(0,4).map(g=>({id:g.id,name:g.name,service:g.service,intake:g.intake}));
    await invoke(db,"revise",{id:event,revision:before.revision,start:day+"T11:00",ready:day+"T17:00",
      guests:[...retained,...make(8,1)]});
    await identity(db,owner);
    const edited=await view(db,"event",event);
    await reject(db,()=>invoke(db,"offer",{id:event,revision:before.revision,start,terms:"Out of date",items:makeQuote(edited.guests)}),"22023");
    await invoke(db,"decline_changes",{id:event});
    assert.equal((await view(db,"event",event)).changesDeclined,true);
    await identity(db,organizer);
    await invoke(db,"revise",{id:event,revision:edited.revision,start:day+"T11:00",ready:day+"T17:00",
      guests:(await view(db,"event",event)).guests.filter(g=>g.requested).map(g=>({id:g.id,name:g.name,service:g.service,intake:g.intake}))});
    await identity(db,owner);
    const request=await view(db,"event",event);
    nextQuote=(await invoke(db,"offer",{id:event,revision:request.revision,start:day+"T11:00",terms:"Revised test terms",items:makeQuote(request.guests,16000)})).quote;
    assert.equal((await view(db,"event",event)).accepted.id,quote);
    await identity(db,organizer);
    await reject(db,()=>invoke(db,"accept",{id:event,quote}),"22023");
    await invoke(db,"accept",{id:event,quote:nextQuote});
    const after=await view(db,"event",event);
    assert.equal(after.accepted.items.length,5);
    assert.equal(after.accepted.total,81299);
    assert.equal(after.guests.find(item=>item.id===member).cancelConfirmed,true);
    assert.equal(after.history.find(h=>h.id===quote).agreement.total,91299);
    await db.query("reset role");
    await reject(db,()=>db.query("update group_ops.quotes set labor_cents=1 where id=$1",[quote]),"55000");
  });

  await t.test("an expired alternate releases its own hold and preserves the accepted agreement",async()=>{
    await identity(db,owner);
    const current=await view(db,"event",event);
    const replacement=(await invoke(db,"offer",{id:event,revision:current.revision,start:day+"T11:15",
      terms:"An alternate quote that should expire",items:makeQuote(current.guests,16000)})).quote;
    await db.query("reset role");
    await db.query("update group_ops.reservations set expires_at=clock_timestamp()-interval '1 second' where quote_id=$1",[replacement]);
    await identity(db,organizer);
    const after=await view(db,"event",event);
    assert.equal(after.holdsExpired,true);
    assert.equal(after.offered,null);
    assert.equal(after.accepted.id,nextQuote);
    await reject(db,()=>invoke(db,"accept",{id:event,quote:replacement}),"22023");
    await db.query("reset role");
    assert.equal((await one(db,"select count(*)::int n from group_ops.reservations where event_id=$1 and status='confirmed'",[event])).n,1);
  });

  await t.test("solo reservations block group quotes, and cancellation releases all group capacity",async()=>{
    const at=day+"T17:00:00Z";
    const soloId=await solo(at);
    await identity(db,owner);
    await db.query("select public.booking_quote_offer($1,$2,$3,30,2000,0,false)",[soloId,randomUUID(),at]);
    await identity(db,organizer);
    const second=(await invoke(db,"create",{slug,private:false,title:"Birthday",occasion:"birthday",start:day+"T17:00",guests:make(0,2)})).id;
    await identity(db,owner);
    const draft=await view(db,"event",second);
    await reject(db,()=>invoke(db,"offer",{id:second,revision:draft.revision,start:day+"T17:00",terms:"No payment",items:makeQuote(draft.guests)}),"23P01");
    await identity(db,organizer);
    await invoke(db,"cancel",{id:event});
    assert.equal((await view(db,"event",event)).status,"cancelled");
    await db.query("reset role");
    assert.equal((await one(db,"select count(*)::int n from group_ops.reservations where event_id=$1 and status<>'released'",[event])).n,0);
  });

  await t.test("DST rejects skipped time and separates two repeated occurrences",async()=>{
    await db.query("reset role");
    await reject(db,()=>one(db,"select group_ops.wall_time('2027-03-14T02:15','America/Chicago','first')"),"22023");
    const result=await one(db,`select extract(epoch from (group_ops.wall_time('2027-11-07T01:15','America/Chicago','second')
      -group_ops.wall_time('2027-11-07T01:15','America/Chicago','first')))::int difference`);
    assert.equal(result.difference,3600);
  });
 } finally {
  await db.query("rollback");
  await db.end();
 }
});

test("a solo request waits on an in-flight group hold for the same stylist", async () => {
 const [first,second]=await Promise.all([connectLocalLedger(),connectLocalLedger()]);
 // The seeded demo business is shared and the entire exercise, including users, is rolled back.
 const owner="9a000000-0000-4000-8000-000000000001", business="9b000000-0000-4000-8000-000000000001";
 const [organizer,customer]=[randomUUID(),randomUUID()];
 try{
  await first.query("begin");
  await second.query("begin");
  await first.query("update auth.users set email_confirmed_at=now() where id=$1",[owner]);
  await first.query("insert into auth.users(id,aud,role,email,email_confirmed_at) values($1,'authenticated','authenticated',$2,now())",[organizer,`${organizer}@example.test`]);
  await second.query("insert into auth.users(id,aud,role,email,email_confirmed_at) values($1,'authenticated','authenticated',$2,now())",[customer,`${customer}@example.test`]);
  const service=await one(first,"select id from public.services where business_id=$1 and active order by duration_minutes limit 1",[business]);
  const {day}=await one(first,"select ((now() at time zone 'America/Los_Angeles')::date+28)::text as day");
  const start=day+"T10:00";
  const started=await one(first,"select group_ops.wall_time($1,'America/Los_Angeles','first') as at",[start]);
  await identity(first,organizer);
  const {id}=await invoke(first,"create",{slug:"desert-braid-studio",private:false,title:"Concurrency fixture",occasion:"family",start,
    guests:[{name:"One",service:service.id},{name:"Two",service:service.id}]});
  await identity(first,owner);
  const group=await view(first,"event",id);
  await invoke(first,"offer",{id,revision:group.revision,start,terms:"Sandbox fixture",
    items:group.guests.map(g=>({guest:g.id,duration:30,buffer:5,labor:1500,materials:0}))});
  await identity(second,customer);
  await second.query("set local lock_timeout='300ms'");
  await reject(second,()=>second.query("select public.booking_request_create($1,'desert-braid-studio',$2,$3,'',false)",
    [randomUUID(),service.id,started.at]),"55P03");
  await first.query("rollback");
  await second.query("select public.booking_request_create($1,'desert-braid-studio',$2,$3,'',false)",[randomUUID(),service.id,started.at]);
 } finally{
  await Promise.allSettled([first.query("rollback"),second.query("rollback")]);
  await Promise.all([first.end(),second.end()]);
 }
});
