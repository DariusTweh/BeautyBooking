import { randomUUID } from "node:crypto";
import { connectLocalLedger } from "./payment-simulation-store.mjs";

const db=await connectLocalLedger();
const label="E2.5 HISTORICAL SANDBOX FIXTURE";
try {
  await db.query("begin");
  const existing=(await db.query("select id from group_ops.events where title=$1",[label])).rows[0];
  if (existing) {await db.query("commit");console.log(JSON.stringify({event:existing.id,existing:true}));process.exit(0);}
  const fixture=(await db.query(`select b.id business,b.owner_id stylist,s.id service,s.name service_name,u.id organizer
    from stripe_sandbox.sellers seller join public.businesses b on b.id=seller.business_id
    join public.services s on s.business_id=b.id and s.active
    join auth.users u on u.email='demo-organizer@example.test' and u.email_confirmed_at is not null
    where seller.account_id='acct_1UpikNB6cvPz8u7v' and seller.active limit 1`)).rows[0];
  if (!fixture) throw new Error("The local sandbox seller and organizer demo account are required.");
  const day=(await db.query("select to_char((now() at time zone 'UTC')::date-1,'YYYY-MM-DD') as day")).rows[0].day;
  const at=(time)=>`${day}T${time}:00Z`;
  const event=randomUUID(), guests=[randomUUID(),randomUUID()];
  await db.query(`insert into group_ops.events(id,business_id,organizer_id,title,occasion,timezone,proposed_start,status)
    values($1,$2,$3,$4,'wedding','UTC',$5,'requested')`,[event,fixture.business,fixture.organizer,label,at("10:00")]);
  for(let index=0;index<2;index++) await db.query(`insert into group_ops.guests(id,event_id,name,service_id,requested_service,position)
    values($1,$2,$3,$4,$5,$6)`,[guests[index],event,`Historical test guest ${index+1}`,fixture.service,
      {name:fixture.service_name,labor:15000,materials:0,duration:50,buffer:10},index+1]);
  const quote=(await db.query(`insert into group_ops.quotes(event_id,version,request_revision,starts_at,ends_at,occupied_until,location_hint,terms,
    labor_cents,materials_cents,expires_at) values($1,1,1,$2,$3,$4,'',
    'Controlled historical sandbox appointment; completion and payments use test data only.',30000,0,$5) returning id`,
    [event,at("10:00"),at("11:50"),at("12:00"),at("09:00")])).rows[0].id;
  for(let index=0;index<2;index++)await db.query(`insert into group_ops.quote_items(event_id,quote_id,guest_id,guest_name,service_name,position,
    starts_at,ends_at,duration_minutes,buffer_minutes,labor_cents,materials_cents) values($1,$2,$3,$4,$5,$6,$7,$8,50,10,15000,0)`,
    [event,quote,guests[index],`Historical test guest ${index+1}`,fixture.service_name,index+1,at(index===0?"10:00":"11:00"),at(index===0?"10:50":"11:50")]);
  await db.query(`insert into group_ops.reservations(business_id,event_id,quote_id,occupied,status)
    values($1,$2,$3,tstzrange($4,$5,'[)'),'confirmed')`,[fixture.business,event,quote,at("10:00"),at("12:00")]);
  await db.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:fixture.organizer})]);
  await db.query("update group_ops.events set accepted_quote=$2,status='confirmed' where id=$1",[event,quote]);
  // Local-only historical fixture: give its retroactive test deposit one hour.
  // No user booking, accepted quote, completion, or production clock is changed.
  await db.query("update group_pay.plans set state='provisional',deadline=clock_timestamp()+interval '1 hour' where quote_id=$1",[quote]);
  await db.query("commit");
  console.log(JSON.stringify({event,quote,guests,organizer:"demo-organizer@example.test",stylist:"demo-stylist@example.test"}));
} catch(error) {await db.query("rollback");throw error;}
finally {await db.end();}
