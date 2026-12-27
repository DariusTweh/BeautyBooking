import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { connectLocalLedger } from "./payment-simulation-store.mjs";

test("manual appointments block online slots, keep external payments private, and release cancelled times", async () => {
  const db = await connectLocalLedger();
  const [owner, outsider, business, service, client, appointment] = Array.from({ length: 6 }, randomUUID);
  const slug = `manual-${business.slice(0, 8)}`;
  const scope = async user => {
    await db.query("reset role");
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user })]);
    await db.query("set local role authenticated");
  };
  const expectDenied = async (fn, code) => {
    await db.query("savepoint denied");
    try { await assert.rejects(fn, { code }); }
    finally { await db.query("rollback to savepoint denied"); }
  };
  const write = (id, command, details) => db.query("select public.write_manual_appointment($1,$2,$3)", [command,id,details]);
  try {
    await db.query("begin");
    await db.query(`insert into auth.users(id,aud,role,email,email_confirmed_at)
      select id,'authenticated','authenticated',id::text||'@manual.example.test',now()
      from unnest($1::uuid[]) id`, [[owner,outsider]]);
    await db.query(`insert into public.businesses(id,owner_id,slug,name,professional_name,city,region,timezone,visibility,status)
      values($1,$2,$3,'Test studio','Stylist','Des Moines','IA','UTC','public','published')`, [business,owner,slug]);
    await db.query(`insert into public.services(id,business_id,name,duration_minutes,buffer_minutes,labor_cents)
      values($1,$2,'Test service',60,15,8500)`, [service,business]);
    await db.query("insert into public.availability_rules(business_id,weekday,opens,closes) select $1,w,480,1200 from generate_series(0,6) w", [business]);
    await db.query("insert into public.stylist_clients(id,business_id,name,private_notes) values($1,$2,'Fixture client','Private note')", [client,business]);
    const { rows: [{ local_day: day }] } = await db.query("select to_char((now() at time zone 'UTC')::date+2,'YYYY-MM-DD') as local_day");
    const details = { client, service, start: `${day}T10:00`, timezone:"UTC", minutes:60, price_cents:8500, deposit_cents:1500 };
    await scope(owner);
    await write(appointment,"create",details);
    await write(appointment,"create",details);
    assert.equal((await db.query("select count(*)::int n from public.manual_appointments where id=$1",[appointment])).rows[0].n,1);
    await expectDenied(() => write(randomUUID(),"create",{ ...details,start:`${day}T11:00` }),"23P01");
    await expectDenied(() => write(randomUUID(),"create",{ ...details,start:`${day}T07:00` }),"22023");
    await scope(outsider);
    assert.equal((await db.query("select * from public.stylist_clients where id=$1",[client])).rowCount,0);
    assert.equal((await db.query("select * from public.manual_appointments where id=$1",[appointment])).rowCount,0);
    await expectDenied(() => write(appointment,"cancel",{}),"42501");
    const slots = () => db.query("select to_char(starts_at at time zone 'UTC','HH24:MI') t from public.booking_slots($1,$2,$3,false)",[slug,service,day]);
    assert.ok(!(await slots()).rows.some(row=>row.t==="10:00"));
    await scope(owner);
    await write(appointment,"capture_external",{external_paid_cents:1500});
    const booked = (await db.query("select price_cents,deposit_cents,external_paid_cents,status from public.manual_appointments where id=$1",[appointment])).rows[0];
    assert.deepEqual(booked,{price_cents:8500,deposit_cents:1500,external_paid_cents:1500,status:"scheduled"});
    await write(appointment,"reschedule",{ start:`${day}T13:00`,timezone:"UTC" });
    assert.ok((await slots()).rows.some(row=>row.t==="10:00"));
    assert.ok(!(await slots()).rows.some(row=>row.t==="13:00"));
    await write(appointment,"cancel",{});
    assert.ok((await slots()).rows.some(row=>row.t==="13:00"));
  } finally {
    await db.query("rollback");
    await db.end();
  }
});
