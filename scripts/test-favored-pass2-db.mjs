import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import pg from "pg";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const url = new URL(process.env.PASS_A_TEST_DB_URL ?? "postgres://invalid");
if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) throw new Error("Loopback database required.");
const db = new pg.Client({ connectionString: url.href });
await db.connect();

async function row(sql, args = []) {
  return (await db.query(sql, args)).rows[0];
}
async function asUser(id) {
  await db.query("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,true)", [id ?? ""]);
  if (id) await db.query("set local role authenticated");
}
async function reject(run, code) {
  await db.query("savepoint expected_failure");
  try { await assert.rejects(run, { code }); }
  finally { await db.query("rollback to expected_failure"); await db.query("release expected_failure"); }
}

try {
  await db.query("begin");
  assert.deepEqual(await row(`select booking_engine.v1_forfeiture(15000,15000,20000) capped,
    booking_engine.v1_forfeiture(5000,15000,20000) disclosed,
    booking_engine.v1_forfeiture(5000,2000,20000) paid,
    booking_engine.v1_late_fee(2500,5000) percentage,booking_engine.v1_late_fee(2500,30000) flat`),
    { capped: 10000, disclosed: 5000, paid: 2000, percentage: 500, flat: 2500 });
  const windows = await row(`select
    booking_engine.v1_deadline('2026-11-01 18:00Z','2026-10-29 18:00Z',48) ordinary,
    booking_engine.v1_deadline('2026-11-01 18:00Z','2026-11-01 17:01Z',48) grace,
    booking_engine.v1_deadline('2026-11-01 18:00Z','2026-11-01 17:45Z',48) capped`);
  assert.equal(windows.ordinary.toISOString(), "2026-10-30T18:00:00.000Z");
  assert.equal(windows.grace.toISOString(), "2026-11-01T17:31:00.000Z");
  assert.equal(windows.capped.toISOString(), "2026-11-01T18:00:00.000Z");

  const [owner, reviewer, professional, customer, outsider] = Array.from({ length: 5 }, () => randomUUID());
  const tag = randomUUID().slice(0, 8);
  for (const account of [owner, reviewer, professional, customer, outsider]) {
    await db.query("insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values($1,$2,now(),$3)",
      [account, `${account}@example.test`, { favored_adult: account !== outsider }]);
  }
  await db.query("insert into trust_ops.staff values($1,'legal_owner'),($2,'verification'),($2,'support')", [owner, reviewer]);
  const business = randomUUID();
  const service = randomUUID();
  await db.query(`insert into public.businesses(id,owner_id,slug,name,professional_name,city,region,timezone,status,visibility)
    values($1,$2,$3,'Pilot Studio','Test Professional','Des Moines','IA','America/Chicago','published','public')`,
  [business, professional, `pilot-${tag}`]);
  await db.query("insert into public.services(id,business_id,name,duration_minutes,labor_cents) values($1,$2,'Knotless braids',60,20000)", [service,business]);
  await db.query("insert into trust_ops.verifications(business_id,kind,status) values($1,'identity','verified')", [business]);

  await asUser(owner);
  const governance = (command, payload) => row("select public.favored_v1_governance($1,$2) result", [command, payload]);
  const staff = (command, payload) => row("select public.favored_legal_staff($1,$2) result", [command,payload]);
  const { result: draft } = await staff("draft", {slug:"community-standards",version:`qa-${tag}`,title:"Fixture standards",
    summary:"Synthetic agreement.",body:"Synthetic agreement content for publication gate testing. ".repeat(13)});
  await staff("approve", { id:draft.id,confirm:"yes" });
  await reject(() => staff("schedule", {id:draft.id,effective:"2097-04-08T00:00:00Z"}), "22023");
  const { result: entity } = await governance("entity", {registered_name:"Synthetic Fixture Company",legal_form:"Test LLC",
    jurisdiction:"Iowa",business_address:"1 Test Street, Fixture City",registration:"Fixture registration",
    legal_email:"legal@example.test",privacy_email:"privacy@example.test",support_email:"support@example.test",
    payment_account_reference:"acct_Fixture",effective:"2097-04-07T00:00:00Z"});
  await staff("schedule", {id:draft.id,effective:"2097-04-08T00:00:00Z"});
  await reject(() => governance("service-review", {}), "22023");

  const start = new Date(Date.now()+6*86400e3).toISOString();
  const requestInsert = (id, who = customer, when = start, instant = false) => db.query(`insert into public.booking_requests
    (id,business_id,customer_id,service_id,business_name,service_name,timezone,requested_start,duration_minutes,
      buffer_minutes,labor_cents,materials_cents,currency,request_expires_at,instant_checkout)
    values($1,$2,$3,$4,'Pilot Studio','Knotless braids','America/Chicago',$5,60,0,20000,0,'USD',now()+interval '12 hours',$6)`,
  [id,business,who,service,when,instant]);

  const evidence = {service,status:"registration_verified",scope:"Synthetic braid-only service",reason:"Fixture approval",
    evidence:"Fixture evidence",source:"https://example.test",expires:new Date(Date.now()+10*86400e3).toISOString()};
  await asUser(reviewer);
  await governance("service-review", { ...evidence, status:"pending" });
  await asUser(null);
  assert.equal((await row("select operating_entity_id from favored_legal.documents where id=$1", [draft.id])).operating_entity_id, entity.id);
  await reject(() => requestInsert(randomUUID()), "42501");
  await asUser(reviewer);
  await governance("service-review", evidence);
  await asUser(null);
  await reject(() => requestInsert(randomUUID(), outsider), "42501");
  await reject(() => requestInsert(randomUUID(), customer, new Date(Date.now()+11*86400e3).toISOString()), "42501");
  const policy = { cancellation_hours:48,late_minutes:15,late_fee_cents:2000,deposit_forfeiture_cents:5000 };
  await db.query("insert into booking_engine.stylist_policy_versions(business_id,terms,published_by) values($1,$2,$3)", [business,policy,professional]);
  await reject(() => db.query("insert into booking_engine.stylist_policy_versions(business_id,terms,published_by) values($1,$2,$3)",
    [business,{...policy,refund_conditions:"All deposits are non-refundable."},professional]), "22023");

  await db.query("insert into public.availability_rules(business_id,weekday,opens,closes) select $1,w,480,1080 from generate_series(0,6) w",[business]);
  const merchant = `acct_QA${tag}`;
  await db.query("insert into stripe_sandbox.merchant_accounts(account_id,business_id) values($1,$2)",[merchant,business]);
  async function appointment(dayOffset, { paid = true, state = "confirmed" } = {}) {
    const id = randomUUID(), quote = randomUUID(), checkout = randomUUID(), snapshot = randomUUID();
    const date = new Date(Date.now()+dayOffset*86400e3).toISOString();
    await requestInsert(id, customer, date);
    await db.query(`insert into public.booking_quotes(id,request_id,operation_id,version,starts_at,timezone,duration_minutes,buffer_minutes,
      labor_cents,materials_cents,currency,cancellation_terms,expires_at)
      values($1,$2,$1,1,$3,'America/Chicago',60,0,20000,0,'USD','Favored cancellation protections apply.',$3)`,[quote,id,date]);
    await db.query("insert into public.bookings(id,active_quote_id,starts_at,ends_at) values($1,$2,$3,$3::timestamptz+interval '1 hour')", [id,quote,date]);
    await db.query("update public.booking_requests set status=$2 where id=$1", [id,state]);
    if (paid) {
      await db.query("insert into stripe_sandbox.payment_routes(booking_id,business_id,architecture,merchant_account_id) values($1,$2,'direct_v1',$3)",[id,business,merchant]);
      await db.query(`insert into stripe_sandbox.snapshots(id,booking_id,quote_id,business_id,customer_id,hold_expires_at,
        labor,materials,deposit,protection,cancellation_terms) values($1,$2,$3,$4,$5,$6,20000,0,15000,299,'Fixture terms')`,
      [snapshot,id,quote,business,customer,date]);
      await db.query("insert into stripe_sandbox.checkouts(id,snapshot_id,phase,amount,expires_at,status) values($1,$2,'deposit',15299,$3,'captured')",[checkout,snapshot,date]);
      await db.query(`insert into stripe_sandbox.charges(id,intent_id,checkout_id,booking_id,phase,gross,currency,disposition)
        values($1,$2,$3,$4,'deposit',15299,'usd','accepted')`,[`ch_${checkout.replaceAll("-","")}`,`pi_${checkout.replaceAll("-","")}`,checkout,id]);
    }
    return {id,quote};
  }
  const timely = await appointment(6);
  const late = await appointment(1);
  const stylistCancel = await appointment(2);
  const report = await appointment(-1,{paid:false});
  const noShowA = await appointment(-2,{paid:false});
  const noShowB = await appointment(-3,{paid:false});
  const complete = await appointment(3,{state:"in_progress"});
  const movable = await appointment(9,{paid:false});
  const freeStart = new Date(Date.now()+7*86400e3);
  freeStart.setUTCHours(17,0,0,0);
  const anotherStart = new Date(Date.now()+8*86400e3);
  anotherStart.setUTCHours(17,0,0,0);
  const operation = (id, command, payload={}) => row("select public.favored_v1_appointment($1,$2,$3) result", [id,command,payload]);
  const transition = (id, name) => row("select public.booking_transition($1,$2,'fixture',$1) status",[id,name]);
  await db.query("update booking_engine.v1_terms set deadline=now()-interval '1 minute' where quote_id=$1",[late.quote]);
  await asUser(customer);
  const freeOperation = randomUUID();
  const freeMove = await row("select public.favored_v1_reschedule($1,$2,$3) choice",[movable.id,freeStart,freeOperation]);
  assert.equal(freeMove.choice,"free_confirmed");
  assert.equal((await row("select public.favored_v1_reschedule($1,$2,$3) choice",[movable.id,anotherStart,randomUUID()])).choice,"pending");
  await transition(timely.id,"cancel");
  await transition(timely.id,"cancel");
  await transition(late.id,"cancel");
  await asUser(professional);
  await transition(stylistCancel.id,"cancel");
  await reject(() => transition(report.id,"no_show"),"42501");
  await operation(report.id,"report-no-show",{note:"Fixture no-show report"});
  await operation(noShowA.id,"report-no-show",{note:"First confirmed report"});
  await operation(noShowB.id,"report-no-show",{note:"Second confirmed report"});
  await transition(complete.id,"complete");
  await row("select public.favored_v1_completion($1,'external-balance','cash')",[complete.id]);
  await asUser(customer);
  await operation(report.id,"challenge-no-show",{note:"I arrived and sought help."});
  await row("select public.favored_v1_completion($1,'confirm')",[complete.id]);
  await asUser(reviewer);
  await reject(() => operation(report.id,"confirm-no-show",{note:"Too early"}),"22023");
  await operation(report.id,"dismiss-no-show",{note:"Conflicting evidence supports dismissal."});
  await asUser(null);
  await db.query("update booking_engine.v1_no_shows set challenge_until=now()-interval '1 second' where booking_id=any($1::uuid[])",
    [[noShowA.id,noShowB.id]]);
  await asUser(reviewer);
  await operation(noShowA.id,"confirm-no-show",{note:"Reviewed first report after the challenge window."});
  assert.equal((await row("select public.favored_v1_appointment($1,'read') result",[noShowA.id])).result.status,"no_show");
  await operation(noShowB.id,"confirm-no-show",{note:"Reviewed second report after the challenge window."});
  await asUser(outsider);
  await reject(() => operation(timely.id,"read"),"42501");
  await asUser(null);
  const amounts = id => row("select principal_refund,fee_refund,forfeited from stripe_sandbox.v1_refund_obligations where booking_id=$1",[id]);
  assert.deepEqual(await amounts(timely.id),{principal_refund:15000,fee_refund:299,forfeited:0});
  assert.deepEqual(await amounts(late.id),{principal_refund:10000,fee_refund:0,forfeited:5000});
  assert.deepEqual(await amounts(stylistCancel.id),{principal_refund:15000,fee_refund:299,forfeited:0});
  assert.equal((await row("select count(*) as total from stripe_sandbox.v1_refund_obligations where booking_id=$1",[timely.id])).total,"1");
  assert.ok(await row("select since from booking_engine.v1_request_only where account_id=$1",[customer]));
  await reject(() => requestInsert(randomUUID(),customer,start,true),"42501");
  await requestInsert(randomUUID(),customer);
  await asUser(professional);
  await operation(complete.id,"block");
  await asUser(null);
  await reject(() => requestInsert(randomUUID(),customer),"42501");
  await asUser(professional);
  await operation(complete.id,"unblock");
  await asUser(null);
  await requestInsert(randomUUID(),customer);
  assert.equal((await row("select platform_ops.queue_v1_credential_reminders() queued")).queued,1);
  assert.equal((await row("select platform_ops.queue_v1_credential_reminders() queued")).queued,0);
  assert.equal((await row("select state from booking_engine.v1_no_shows where booking_id=$1",[report.id])).state,"dismissed");
  assert.equal((await row("select qualifies from platform_ops.welcome_reward_progress where booking_id=$1",[complete.id])).qualifies,true);

  await asUser(customer);
  await row("select public.favored_v1_completion($1,'dispute')",[complete.id]);
  const issue = await row("select public.favored_v1_dispute('submit',$1,$2) response",[complete.id,{
    category:"ordinary_quality",operation:randomUUID(),note:"Fixture ordinary quality review",
  }]);
  assert.ok(issue.response.id);
  const issueDetail = await row("select public.favored_v1_dispute('read',$1) response",[issue.response.id]);
  assert.equal(issueDetail.response.topic,"ordinary_quality");
  assert.ok(issueDetail.response.professional_response_by);
  await row("select public.favored_v1_recovery_preference($1,true)",[complete.id]);
  await db.query("select public.favored_request_account_deletion()");
  await db.query("select public.favored_request_account_deletion()");
  await asUser(null);
  assert.equal((await row("select qualifies from platform_ops.welcome_reward_progress where booking_id=$1",[complete.id])).qualifies,false);
  assert.equal((await row("select count(*) total from favored_legal.deletion_requests where account_id=$1",[customer])).total,"1");
  assert.equal((await row("select count(*) total from stripe_sandbox.jobs where input->>'charge' in (select charge_id from stripe_sandbox.v1_refund_obligations)")).total,"0");
  await db.query("insert into group_pay.direct_merchants values($1,$2)",[business,merchant]);
  await db.query("insert into trust_ops.staff values($1,'finance')",[reviewer]);
  const groupDay = new Date(Date.now()+8*86400e3).toISOString().slice(0,10);
  const groupCommand = async (command, payload) => (await row("select public.group_write($1,$2) response",
    [command,{...payload,operation:randomUUID()}])).response;
  await asUser(customer);
  const group = await groupCommand("create",{slug:`pilot-${tag}`,private:false,title:"Synthetic two-person group",occasion:"family",
    start:`${groupDay}T10:00`,guests:[{name:"Organizer",service},{name:"Guardian place",service}]});
  await asUser(null);
  const places = (await db.query("select id from group_ops.guests where event_id=$1 order by position",[group.id])).rows;
  await asUser(professional);
  const items=places.map((place,index)=>({guest:place.id,day:groupDay,time:index===0?"10:00":"12:00",
    occurrence:"first",duration:60,buffer:10,labor:20000,materials:0}));
  const {response: groupQuote} = await row("select public.group_schedule_quote($1,$2,1,$3,'Favored cancellation terms',true) response",
    [group.id,randomUUID(),JSON.stringify(items)]);
  await asUser(customer);
  await groupCommand("accept",{id:group.id,quote:groupQuote.quote});
  for (const [index, place] of places.entries()) {
    await db.query("select public.group_payment_attest($1,$2,$3)",[group.id,place.id,index===0?"self":"guardian"]);
    await db.query("select public.group_payment_consent($1,$2,$3)",[group.id,groupQuote.quote,place.id]);
  }
  const {response: groupCheckout}=await row("select public.group_payment_prepare($1,'deposit') response",[group.id]);
  const provider=groupCheckout.id.replaceAll("-","");
  await asUser(null);
  await db.query("update group_pay.checkouts set state='open',session_id=$2 where id=$1",[groupCheckout.id,`cs_test_${provider}`]);
  await row("select group_pay.apply_capture($1,$2,$3,$4,$5)",[groupCheckout.id,`cs_test_${provider}`,`pi_${provider}`,`ch_${provider}`,groupCheckout.cents]);
  await asUser(customer);
  await db.query("select public.group_cancel_represented_place($1,$2)",[group.id,places[1].id]);
  await asUser(null);
  const groupRefund=await row(`select basis.payer_id,basis.principal_refund,basis.fee_refund,j.id,j.finance_review_id,j.cents
    from group_pay.v1_place_refund_basis basis join group_pay.refund_jobs j on j.id=basis.job_id where basis.guest_id=$1`,[places[1].id]);
  assert.equal(groupRefund.payer_id,customer);
  assert.equal(groupRefund.fee_refund,249);
  assert.equal(groupRefund.cents,groupRefund.principal_refund+249);
  assert.equal((await row("select requested from group_ops.guests where id=$1",[places[0].id])).requested,true);
  await asUser(reviewer);
  await row("select public.finance_review_decide($1,true,'Synthetic approved allocation')",[groupRefund.finance_review_id]);
  await asUser(null);
  assert.equal((await row("select group_pay.direct_refund_approved($1) as ready",[groupRefund.id])).ready,true);
  assert.equal((await row("select count(*) total from group_pay.refunds where charge_id=$1",[`ch_${provider}`])).total,"0");
  console.log("Pass 2 SQL regression passed: entity publication, verified service and expiry, adult eligibility, cancellation and fee cents, idempotency, dispute scope, first free reschedule, consented recovery, no-show restrictions, studio blocks, credential reminders, shared group refund allocation, cash completion, loyalty and deletion intake.");
} finally {
  await db.query("rollback");
  await db.end();
}
