import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import pg from "pg";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const url = new URL(process.env.PASS_A_TEST_DB_URL ?? "postgres://invalid");
if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) throw new Error("Loopback database required.");
const saveRestoreFixture = process.env.FAVORED_SAVE_SYNTHETIC_RESTORE_FIXTURE === "true";
if (saveRestoreFixture && !/^\/favored_stripe_test_[a-f0-9]{16}$/.test(url.pathname)) {
  throw new Error("Restore fixtures may only be saved in the generated local source database.");
}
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
  assert.deepEqual((await row(`select array(select booking_engine.v1_late_fee(2500,price)
    from unnest(array[4000,7000,17000,26000,40000]) price) caps`)).caps, [400,700,1700,2500,2500]);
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
  const testAddon = randomUUID();
  await db.query("insert into public.service_add_ons(id,business_id,name,price_cents,duration_minutes) values($1,$2,'Extra finish',2500,30)",[testAddon,business]);
  await db.query("update public.services set menu_details=jsonb_build_object('addonIds',jsonb_build_array($1::uuid)) where id=$2",[testAddon,service]);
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
  await db.query(`insert into public.booking_reservations(business_id,request_id,quote_id,occupied,status)
    select $1,id,active_quote_id,tstzrange(starts_at,ends_at,'[)'),'confirmed' from public.bookings where id=$2`,
    [business,noShowA.id]);
  const complete = await appointment(3,{state:"in_progress"});
  const movable = await appointment(9);
  await db.query(`insert into public.booking_reservations(business_id,request_id,quote_id,occupied,status)
    select $1,id,active_quote_id,tstzrange(starts_at,ends_at,'[)'),'confirmed' from public.bookings where id=$2`,
    [business,movable.id]);
  const freeStart = new Date(Date.now()+7*86400e3);
  freeStart.setUTCHours(17,0,0,0);
  const anotherStart = new Date(Date.now()+8*86400e3);
  anotherStart.setUTCHours(17,0,0,0);
  const guardianSlot = new Date(Date.now()+4*86400e3);
  guardianSlot.setUTCHours(16,0,0,0);
  const childA = randomUUID(), childB = randomUUID();
  const guardianRequest = (id, name, age, attested, start = guardianSlot) => row(
    "select public.favored_v1_guardian_request($1,$2,$3,$4,'',false,'{}',$5,$6,$7) id",
    [id,`pilot-${tag}`,service,start,name,age,attested],
  );
  const guardianIntake = id => row("select public.favored_v1_guardian_intake($1) data",[id]);
  await asUser(outsider);
  await reject(() => guardianRequest(childA,"Fixture A","6-12",true),"42501");
  await asUser(customer);
  await reject(() => guardianRequest(childA,"Fixture A","6-12",true),"42501");
  await asUser(null);
  // Exercise historical guardian records in this rollback-only fixture.
  await db.query("savepoint historical_guardian");
  await db.query("grant execute on function public.favored_v1_guardian_request(uuid,text,uuid,timestamptz,text,boolean,uuid[],text,text,boolean) to authenticated");
  await asUser(customer);
  await reject(() => guardianRequest(childA,"Fixture A","6-12",false),"22023");
  assert.equal((await guardianRequest(childA,"Fixture A","6-12",true)).id,childA);
  assert.equal((await guardianRequest(childA,"Fixture A","6-12",true)).id,childA);
  await reject(() => guardianRequest(childA,"Changed child","13-17",true),"22023");
  assert.equal((await guardianRequest(childB,"Fixture B","13-17",true,new Date(+guardianSlot+2*3600e3))).id,childB);
  assert.deepEqual((await guardianIntake(childB)).data,{name:"Fixture B",age_band:"13-17"});
  await asUser(professional);
  assert.deepEqual((await guardianIntake(childA)).data,{name:"Fixture A",age_band:"6-12"});
  await asUser(outsider);
  assert.equal((await guardianIntake(childA)).data,null);
  await asUser(null);
  assert.equal((await row("select count(*) total from public.booking_requests where customer_id=$1 and id=any($2::uuid[])",
    [customer,[childA,childB]])).total,"2");
  await db.query("rollback to savepoint historical_guardian");
  const operation = (id, command, payload={}) => row("select public.favored_v1_appointment($1,$2,$3) result", [id,command,payload]);
  const transition = (id, name) => row("select public.booking_transition($1,$2,'fixture',$1) status",[id,name]);
  await db.query("update booking_engine.v1_terms set deadline=now()-interval '1 minute' where quote_id=$1",[late.quote]);
  await asUser(customer);
  assert.deepEqual((await operation(timely.id,"read")).result.cancellation_preview,
    {timely:true,principal_refund:15000,fee_refund:299,forfeited:0});
  assert.deepEqual((await operation(late.id,"read")).result.cancellation_preview,
    {timely:false,principal_refund:10000,fee_refund:0,forfeited:5000});
  const freeOperation = randomUUID();
  const freeMove = await row("select public.favored_v1_reschedule($1,$2,$3) choice",[movable.id,freeStart,freeOperation]);
  assert.equal(freeMove.choice,"free_confirmed");
  assert.equal((await row("select public.favored_v1_reschedule($1,$2,$3) choice",[movable.id,freeStart,freeOperation])).choice,"free_confirmed");
  const nextOperation = randomUUID();
  assert.equal((await row("select public.favored_v1_reschedule($1,$2,$3) choice",[movable.id,anotherStart,nextOperation])).choice,"pending");
  assert.equal(+((await row("select starts_at from public.bookings where id=$1",[movable.id])).starts_at),+freeStart);
  await reject(() => row("select public.favored_approve_reschedule($1,$2)",[movable.id,nextOperation]),"42501");
  await asUser(professional);
  await row("select public.favored_approve_reschedule($1,$2)",[movable.id,nextOperation]);
  await row("select public.favored_approve_reschedule($1,$2)",[movable.id,nextOperation]);
  assert.equal(+((await row("select starts_at from public.bookings where id=$1",[movable.id])).starts_at),+anotherStart);
  const amendmentStart = new Date(+anotherStart+3*3600e3);
  const amendmentOperation = randomUUID();
  const amendment = (await row("select public.favored_reschedule_amendment($1,null,$2,$3,$4) result",
    [movable.id,amendmentOperation,amendmentStart,testAddon])).result;
  await asUser(customer);
  await reject(() => row("select public.booking_quote_accept($1,$2)",[movable.id,amendment.quote]),"42501");
  await row("select public.favored_update_invoice($1,'approve',$2,$3)",[movable.id,randomUUID(),{target:amendmentOperation}]);
  const movedInvoice = (await row("select public.favored_individual_invoice($1) data",[movable.id])).data;
  assert.equal(movedInvoice.total,22500);
  assert.equal(movedInvoice.deposit_paid,15000);
  assert.equal(movedInvoice.booking_fee,299);
  assert.equal(movedInvoice.outstanding,7500);
  assert.equal(+((await row("select starts_at from public.bookings where id=$1",[movable.id])).starts_at),+amendmentStart);
  await asUser(null);
  assert.equal((await row("select count(*) total from stripe_sandbox.charges where booking_id=$1",[movable.id])).total,"1");
  assert.equal((await row("select count(*) total from public.booking_reservations where request_id=$1 and status='confirmed'",[movable.id])).total,"1");
  const professionalCharge = (await row("select id from stripe_sandbox.charges where booking_id=$1",[stylistCancel.id])).id;
  await db.query("insert into stripe_sandbox.application_fees(id,charge_id,merchant_account_id,cents) values($1,$2,$3,299)",
    [`fee_${tag}professional`,professionalCharge,merchant]);
  await asUser(customer);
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
  const getInvoice = async id => (await row("select public.favored_individual_invoice($1) invoice", [id])).invoice;
  const change = (id, command, payload, operation = randomUUID()) => row(
    "select public.favored_update_invoice($1,$2,$3,$4)", [id,command,operation,payload]);
  const prepare = (appointment, who, revision, account = merchant) => row(
    "select stripe_sandbox.prepare_invoice_checkout($1,$2,$3,$4,$5) as id",
    [who, appointment.id, appointment.quote, account, revision]);
  const capture = (attempt, cents, reference, account = merchant) => row(
    "select stripe_sandbox.apply_owned_capture($1,$2,$3,$4,'usd',$5) as state",
    [attempt,`pi_${reference}`,`ch_${reference}`,cents,account]);
  assert.equal((await getInvoice(complete.id)).outstanding,5000);
  await reject(() => row("select public.favored_v1_completion($1,'external-balance','cash')",[complete.id]),"22023");
  const verbal = randomUUID();
  await change(complete.id,"add-charge",{description:"Detangling",reason:"Additional prep",
    cents:2000,agreement:"verbal",occurred_at:new Date().toISOString()},verbal);
  assert.equal((await getInvoice(complete.id)).outstanding,7000);
  assert.equal((await getInvoice(complete.id)).adjustments[0].agreement,"verbal");
  const cashOperation = randomUUID();
  const cash = {method:"cash",cents:7000,occurred_at:new Date().toISOString()};
  await change(complete.id,"record-payment",cash,cashOperation);
  await change(complete.id,"record-payment",cash,cashOperation);
  assert.equal((await getInvoice(complete.id)).external_payments.length,1);
  assert.equal((await getInvoice(complete.id)).outstanding,0);

  await asUser(null);
  const mixed = await appointment(2,{state:"in_progress"});
  const stale = await appointment(2,{state:"in_progress"});
  await asUser(professional);
  await transition(mixed.id,"complete");
  await transition(stale.id,"complete");
  const optional = randomUUID(), declined = randomUUID();
  await change(mixed.id,"add-charge",{description:"Blow dry",reason:"Preparation",cents:2000,agreement:"digital"},optional);
  await change(mixed.id,"add-charge",{description:"Styling",reason:"Optional",cents:3000,agreement:"digital"},declined);
  await reject(() => change(mixed.id,"add-charge",{description:"Late fee",reason:"Late arrival",cents:1500,agreement:"verbal",
    occurred_at:new Date().toISOString()}),"22023");
  await asUser(outsider);
  await reject(() => getInvoice(mixed.id),"42501");
  await reject(() => change(mixed.id,"approve",{target:optional}),"42501");
  await asUser(customer);
  assert.equal((await getInvoice(mixed.id)).outstanding,5000);
  await change(mixed.id,"approve",{target:optional});
  await change(mixed.id,"decline",{target:declined});
  assert.equal((await getInvoice(mixed.id)).outstanding,7000);
  await asUser(professional);
  await change(mixed.id,"record-payment",{...cash,cents:1000,occurred_at:new Date().toISOString()});
  await change(mixed.id,"discount",{description:"Courtesy",reason:"Customer care",cents:500});
  assert.equal((await getInvoice(mixed.id)).outstanding,5500);
  const staleAdjustment = randomUUID();
  await change(stale.id,"add-charge",{description:"Materials",reason:"Extra bundle",cents:1000,agreement:"verbal",
    occurred_at:new Date().toISOString()},staleAdjustment);
  const mixedInvoice = await getInvoice(mixed.id);
  const staleInvoice = await getInvoice(stale.id);
  await asUser(null);
  await reject(() => prepare(mixed,outsider,mixedInvoice.revision),"42501");
  await reject(() => prepare(mixed,customer,mixedInvoice.revision,"acct_wrong"),"42501");
  await reject(() => prepare(mixed,customer,"stale"),"22023");
  await reject(() => row("select stripe_sandbox.prepare_checkout($1,$2,$3,'balance',$4)",[customer,mixed.id,mixed.quote,merchant]),"22023");
  const attempt = (await prepare(mixed,customer,mixedInvoice.revision)).id;
  assert.equal((await prepare(mixed,customer,mixedInvoice.revision)).id,attempt);
  assert.equal((await row("select amount from stripe_sandbox.checkouts where id=$1",[attempt])).amount,5500);
  assert.equal((await capture(attempt,5500,attempt.replaceAll("-",""),"acct_wrong")).state,"conflict");
  assert.equal((await capture(attempt,5500,attempt.replaceAll("-",""))).state,"accepted");
  assert.equal((await capture(attempt,5500,attempt.replaceAll("-",""))).state,"accepted");
  const staleAttempt = (await prepare(stale,customer,staleInvoice.revision)).id;
  await asUser(customer);
  assert.equal((await getInvoice(mixed.id)).outstanding,0);
  assert.equal((await getInvoice(mixed.id)).electronic_paid,5500);
  assert.equal((await getInvoice(mixed.id)).external_paid,1000);
  await row("select public.favored_v1_completion($1,'confirm')",[mixed.id]);
  await row("select public.favored_v1_completion($1,'confirm')",[mixed.id]);
  await asUser(null);
  assert.equal((await row("select count(*)::int as n from platform_ops.welcome_reward_progress where booking_id=$1 and qualifies",
    [mixed.id])).n,1);
  await asUser(customer);
  await change(stale.id,"challenge-charge",{target:staleAdjustment,reason:"I did not agree to these materials."});
  assert.equal((await getInvoice(stale.id)).disputed,true);
  await asUser(null);
  assert.equal((await row("select stripe_sandbox.invoice_checkout_obsolete($1) obsolete",[staleAttempt])).obsolete,true);
  assert.equal((await capture(staleAttempt,6000,staleAttempt.replaceAll("-",""))).state,"refund_due");
  await asUser(customer);
  const challenged = await getInvoice(stale.id);
  assert.equal(challenged.electronic_paid,0);
  assert.equal(challenged.reconciliation,true);
  assert.ok(challenged.adjustments[0].case_id);
  assert.equal((await getInvoice(mixed.id)).history.some(version=>version.event==="Stripe settlement"),true);
  const methodChange = randomUUID();
  await asUser(professional);
  await row("select public.favored_save_balance_methods(array['cash'])");
  assert.ok((await getInvoice(mixed.id)).methods.includes("card"),"Settings do not rewrite an appointment agreement");
  await change(stale.id,"propose-methods",{methods:["cash","zelle"]},methodChange);
  assert.ok((await getInvoice(stale.id)).methods.includes("card"));
  await asUser(customer);
  await change(stale.id,"approve-methods",{target:methodChange});
  assert.deepEqual((await getInvoice(stale.id)).methods,["cash","zelle"]);
  await asUser(null);
  const cashOnly = await appointment(-1,{state:"in_progress"});
  const capOnly = await appointment(-1,{state:"in_progress"});
  await db.query("update booking_engine.v1_terms set arrival_minutes=15,late_fee_cents=1500 where booking_id=any($1::uuid[])", [[cashOnly.id,capOnly.id]]);
  await db.query("update booking_engine.v1_terms set starts_at=now()-interval '16 minutes' where booking_id=$1",[cashOnly.id]);
  await db.query("update public.bookings set starts_at=now()-interval '16 minutes',ends_at=now()+interval '44 minutes' where id=$1",[cashOnly.id]);
  await db.query(`insert into booking_engine.v1_arrivals(booking_id,account_id,checked_in_at)
    select booking_id,$1,starts_at+interval '15 minutes' from booking_engine.v1_terms where booking_id=$2`,[customer,capOnly.id]);
  await asUser(outsider);
  await reject(() => operation(cashOnly.id,"record-arrival"),"42501");
  await asUser(professional);
  await operation(cashOnly.id,"record-arrival");
  await transition(cashOnly.id,"complete");
  await transition(capOnly.id,"complete");
  await reject(() => operation(cashOnly.id,"assess-late"),"42501");
  await asUser(customer);
  assert.equal((await operation(cashOnly.id,"read")).result.arrival_needs_confirmation,true);
  await operation(cashOnly.id,"confirm-arrival");
  await asUser(professional);
  await operation(cashOnly.id,"assess-late");
  await operation(cashOnly.id,"assess-late");
  await reject(() => operation(capOnly.id,"assess-late"),"42501");
  const feeInvoice = await getInvoice(cashOnly.id);
  assert.deepEqual(feeInvoice.methods,["cash"]);
  assert.equal(feeInvoice.deposit,15000);
  assert.equal(feeInvoice.booking_fee,299);
  assert.equal(feeInvoice.late_fee,1500);
  assert.equal(feeInvoice.outstanding,6500);
  await asUser(null);
  await reject(() => prepare(cashOnly,customer,feeInvoice.revision),"22023");
  await asUser(customer);
  await operation(cashOnly.id,"challenge-late",{note:"I arrived before the grace window expired."});
  assert.equal((await getInvoice(cashOnly.id)).disputed,true);
  await asUser(professional);
  await operation(cashOnly.id,"waive-late");
  assert.equal((await getInvoice(cashOnly.id)).late_state,"waived");
  assert.equal((await getInvoice(cashOnly.id)).outstanding,5000);
  await asUser(null);
  assert.equal((await row("select count(*)::int as n from stripe_sandbox.jobs where operation_key like 'invoice-stale:%' and input->>'charge'=$1",
    [`ch_${staleAttempt.replaceAll("-","")}`])).n,1);
  console.log("Invoice fixtures passed for approvals, cash-only deposits, mixed settlement, frozen methods, late fees, Checkout replay and disputed capture.");
  await asUser(customer);
  await operation(report.id,"challenge-no-show",{note:"I arrived and sought help."});
  await row("select public.favored_v1_completion($1,'confirm')",[complete.id]);
  await asUser(reviewer);
  await reject(() => operation(report.id,"confirm-no-show",{note:"Too early"}),"22023");
  await operation(report.id,"dismiss-no-show",{note:"Conflicting evidence supports dismissal."});
  await asUser(null);
  await db.query("update booking_engine.v1_no_shows set challenge_until=now()-interval '1 second' where booking_id=any($1::uuid[])",
    [[noShowA.id,noShowB.id]]);
  const pendingInstant = await appointment(5);
  await db.query("update public.booking_requests set status='awaiting_confirmation',instant_checkout=true,pending_quote_id=$2 where id=$1",
    [pendingInstant.id,pendingInstant.quote]);
  await db.query(`update stripe_sandbox.checkouts c set status='open'
    from stripe_sandbox.snapshots s where s.id=c.snapshot_id and s.booking_id=$1`,[pendingInstant.id]);
  await asUser(reviewer);
  await operation(noShowA.id,"confirm-no-show",{note:"Reviewed first report after the challenge window."});
  assert.equal((await row("select public.favored_v1_appointment($1,'read') result",[noShowA.id])).result.status,"no_show");
  await operation(noShowB.id,"confirm-no-show",{note:"Reviewed second report after the challenge window."});
  await asUser(null);
  assert.equal((await row(`select c.expires_at<=clock_timestamp() expired from stripe_sandbox.checkouts c
    join stripe_sandbox.snapshots s on s.id=c.snapshot_id where s.booking_id=$1`,[pendingInstant.id])).expired,true);
  await reject(() => row("select stripe_sandbox.prepare_checkout($1,$2,$3,'deposit',$4)",
    [customer,pendingInstant.id,pendingInstant.quote,merchant]),"42501");
  assert.equal((await row("select status from public.booking_reservations where request_id=$1",[noShowA.id])).status,"released");
  assert.equal((await row("select count(*)::int as n from platform_ops.notification_outbox where dedupe_key=$1",
    [`v1:reliability-notice:${noShowA.id}`])).n,1);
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
  const credentialNotices = async () => (await row(`select count(*) total from platform_ops.notification_outbox
    where payload->>'business_id'=$1 and payload->>'purpose'='credential_expiration'`,[business])).total;
  assert.equal(await credentialNotices(),"0");
  await row("select platform_ops.queue_v1_credential_reminders()");
  assert.equal(await credentialNotices(),"1");
  await row("select platform_ops.queue_v1_credential_reminders()");
  assert.equal(await credentialNotices(),"1");
  assert.equal((await row("select state from booking_engine.v1_no_shows where booking_id=$1",[report.id])).state,"dismissed");
  assert.equal((await row("select qualifies from platform_ops.welcome_reward_progress where booking_id=$1",[complete.id])).qualifies,true);
  await asUser(customer);
  const completionState = (await row("select public.favored_v1_completion($1,'read') result",[complete.id])).result;
  assert.equal(completionState.state,"loyalty_qualified");
  assert.equal(completionState.financially_settled,true);
  assert.ok(completionState.service_performed_at);
  await asUser(null);
  const qualificationEvidence = await row("select deposit_charge_id is not null as has_deposit, qualified_at is not null as has_timestamp, invalidation_reason from platform_ops.welcome_reward_progress where booking_id=$1",[complete.id]);
  assert.equal(qualificationEvidence.has_deposit,true);
  assert.equal(qualificationEvidence.has_timestamp,true);
  assert.equal(qualificationEvidence.invalidation_reason,null);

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
  const automatic = await row(`select j.id,j.input,stripe_sandbox.direct_refund_authorized(j.id,$1) authorized
    from stripe_sandbox.jobs j where j.operation_key='cancellation-refund:'||$1`,[professionalCharge]);
  assert.equal(automatic.input.reason,"policy_cancellation_refund");
  assert.equal(automatic.input.amount,15299);
  assert.equal(automatic.authorized,true);
  assert.equal((await row("select count(*) total from stripe_sandbox.jobs where input->>'charge' in (select charge_id from stripe_sandbox.v1_refund_obligations)")).total,"1");
  await db.query("insert into group_pay.direct_merchants values($1,$2)",[business,merchant]);
  await db.query("insert into trust_ops.staff values($1,'finance')",[reviewer]);
  await db.query("update trust_ops.v1_dispute_details set professional_response_by=now()-interval '1 minute' where case_id=$1",[issue.response.id]);
  await row("select platform_ops.escalate_v1_disputes()");
  await row("select platform_ops.escalate_v1_disputes()");
  assert.equal((await row(`select count(*) total from trust_ops.audit where action='v1.case.escalated'
    and subject=$1`,[issue.response.id])).total,"1");
  assert.equal((await row("select status from trust_ops.cases where id=$1",[issue.response.id])).status,"review");
  assert.equal((await row("select count(*) total from platform_ops.notification_outbox where payload->>'case'=$1",[issue.response.id])).total,"2");

  const refundCase = (await row("select id from trust_ops.cases where booking_id=$1 and kind='refund'",[timely.id])).id;
  const reliableCase = (await row("select id from trust_ops.cases where booking_id=$1 and kind='refund'",[late.id])).id;
  const refundOperation = randomUUID();
  const timelyCharge = (await row("select charge_id from stripe_sandbox.v1_refund_obligations where booking_id=$1",[timely.id])).charge_id;
  const lateCharge = (await row("select charge_id from stripe_sandbox.v1_refund_obligations where booking_id=$1",[late.id])).charge_id;
  await db.query("insert into stripe_sandbox.application_fees(id,charge_id,merchant_account_id,cents) values($1,$2,$3,299),($4,$5,$3,299)",
    [`fee_${tag}timely`,timelyCharge,merchant,`fee_${tag}late`,lateCharge]);
  const authorize = (id, charge, op) => row("select public.favored_v1_refund($1,$2,$3,'Fixture approval') result",[id,charge,op]);
  await asUser(customer);
  assert.equal((await row("select public.favored_v1_refund($1) result",[refundCase])).result[0].charge,null);
  await reject(() => authorize(refundCase,timelyCharge,refundOperation),"42501");
  await asUser(reviewer);
  const approved = await authorize(refundCase,timelyCharge,refundOperation);
  assert.equal(approved.result.case,refundCase);
  assert.deepEqual(await authorize(refundCase,timelyCharge,refundOperation),approved);
  await reject(() => authorize(refundCase,timelyCharge,randomUUID()),"22023");
  await asUser(null);
  const job = (await row("select refund_job from trust_ops.cases where id=$1",[refundCase])).refund_job;
  assert.equal((await row("select stripe_sandbox.direct_refund_authorized($1,$2) yes",[job,timelyCharge])).yes,true);
  await db.query("update stripe_sandbox.jobs set last_error='SandboxMerchantRefundUnfunded' where id=$1",[job]);
  const refundState = async id => (await row("select (public.favored_v1_refund($1)->0)->>'state' state",[id])).state;
  await asUser(customer);
  assert.equal(await refundState(refundCase),"merchant_shortfall");
  await asUser(null);
  const providerRefund = `re_${tag}timely`;
  await db.query("insert into stripe_sandbox.refunds values($1,$2,15299,'pending',$3)",[providerRefund,timelyCharge,job]);
  await reject(() => db.query("insert into stripe_sandbox.refunds values($1,$2,15299,'pending',$3)",
    [`re_${tag}duplicate`,timelyCharge,job]),"22023");
  await asUser(customer);
  assert.equal(await refundState(refundCase),"pending");
  await asUser(null);
  await db.query("update stripe_sandbox.refunds set status='succeeded' where id=$1",[providerRefund]);
  await db.query("update stripe_sandbox.charges set external_refunded=15299 where id=$1",[timelyCharge]);
  const caseState = async () => (await row("select trust_ops.case_state(c) state from trust_ops.cases c where id=$1",[refundCase])).state;
  assert.equal(await caseState(),"refund_queued");
  await db.query("update stripe_sandbox.application_fees set refunded_cents=299 where charge_id=$1",[timelyCharge]);
  assert.equal(await caseState(),"refunded");
  await db.query("update stripe_sandbox.refunds set status='succeeded' where id=$1",[providerRefund]);
  assert.equal((await row("select count(*) total from platform_ops.notification_outbox where payload->>'case'=$1 and payload->>'state'='confirmed'",[refundCase])).total,"2");

  await db.query("insert into stripe_sandbox.refunds values($1,$2,2500,'succeeded',null)",[`re_${tag}late`,lateCharge]);
  await db.query("update stripe_sandbox.charges set external_refunded=2500 where id=$1",[lateCharge]);
  await asUser(reviewer);
  await authorize(reliableCase,lateCharge,randomUUID());
  await asUser(null);
  assert.deepEqual((await row("select input->'v1_basis' basis from stripe_sandbox.jobs where input->>'charge'=$1",[lateCharge])).basis,
    {principal:7500,fee:0,refunded_before:2500,fee_before:0,fee_ref:`fee_${tag}late`});

  const restore = async () => (await row("select booking_engine.v1_restore_reliability($1) ok",[customer])).ok;
  assert.equal(await restore(),false);
  for (let offset=1; offset<=3; offset++) {
    const completed = await appointment(-offset-10,{state:"in_progress"});
    await asUser(professional);
    await transition(completed.id,"complete");
    await change(completed.id,"record-payment",{...cash,cents:5000,occurred_at:new Date().toISOString()});
    await asUser(customer);
    await row("select public.favored_v1_completion($1,'confirm')",[completed.id]);
    await asUser(null);
    assert.equal(await restore(),false);
  }
  await db.query("update booking_engine.v1_request_only set since=now()-interval '31 days' where account_id=$1",[customer]);
  await db.query("update booking_engine.v1_no_shows set state='disputed' where booking_id=$1",[report.id]);
  assert.equal(await restore(),false);
  await db.query("update booking_engine.v1_no_shows set state='dismissed' where booking_id=$1",[report.id]);
  assert.equal(await restore(),true);
  assert.equal(await restore(),true);
  assert.equal((await row("select count(*) total from trust_ops.audit where action='v1.reliability.restored' and subject=$1",[customer])).total,"1");
  await db.query("insert into booking_engine.v1_request_only values($1,clock_timestamp())",[customer]);
  const appeal = (command) => row("select public.favored_no_show_appeal($1,$2,'Synthetic appeal evidence') result",[noShowB.id,command]);
  await asUser(customer);
  await appeal("file");
  await reject(() => appeal("reverse"),"42501");
  assert.equal((await row("select public.favored_reliability_status() data")).data.open_review,true);
  await asUser(outsider);
  await reject(() => appeal("reverse"),"42501");
  await asUser(reviewer);
  await appeal("reverse");
  await asUser(customer);
  const recovered = (await row("select public.favored_reliability_status() data")).data;
  assert.equal(recovered.since,null);
  assert.equal(recovered.confirmed_no_shows,1);
  await asUser(null);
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
  }
  const consent = place => row("select public.group_payment_consent($1,$2,$3)",[group.id,groupQuote.quote,place]);
  await asUser(null);
  await db.query("insert into booking_engine.v1_request_only values($1,now())",[customer]);
  await asUser(customer);
  await reject(() => consent(places[0].id),"42501");
  await reject(() => row("select public.favored_v1_group_participation($1,$2,'Fixture review')",[group.id,places[0].id]),"42501");
  await asUser(professional);
  await row("select public.favored_v1_group_participation($1,$2,'Fixture review')",[group.id,places[0].id]);
  await asUser(customer);
  await consent(places[0].id);
  await reject(() => consent(places[1].id),"42501");
  await asUser(null);
  await db.query("insert into booking_engine.v1_customer_blocks(business_id,customer_id,blocked_by) values($1,$2,$3)",[business,customer,professional]);
  await asUser(professional);
  await reject(() => row("select public.favored_v1_group_participation($1,$2,'Fixture review')",[group.id,places[1].id]),"22023");
  await asUser(null);
  await db.query("delete from booking_engine.v1_customer_blocks where business_id=$1 and customer_id=$2",[business,customer]);
  await asUser(professional);
  await row("select public.favored_v1_group_participation($1,$2,'Fixture review')",[group.id,places[1].id]);
  await asUser(customer);
  await consent(places[1].id);
  const {response: groupCheckout}=await row("select public.group_payment_prepare($1,'deposit') response",[group.id]);
  const provider=groupCheckout.id.replaceAll("-","");
  await asUser(null);
  await db.query("update group_pay.checkouts set state='open',session_id=$2 where id=$1",[groupCheckout.id,`cs_test_${provider}`]);
  await row("select group_pay.apply_capture($1,$2,$3,$4,$5)",[groupCheckout.id,`cs_test_${provider}`,`pi_${provider}`,`ch_${provider}`,groupCheckout.cents]);
  await asUser(customer);
  await db.query("select public.group_cancel_represented_place($1,$2)",[group.id,places[1].id]);
  await asUser(null);
  const groupRefund=await row(`select basis.payer_id,basis.principal_refund,basis.fee_refund,j.id,j.finance_review_id,j.policy_authorized,j.cents
    from group_pay.v1_place_refund_basis basis join group_pay.refund_jobs j on j.id=basis.job_id where basis.guest_id=$1`,[places[1].id]);
  assert.equal(groupRefund.payer_id,customer);
  assert.equal(groupRefund.fee_refund,249);
  assert.equal(groupRefund.cents,groupRefund.principal_refund+249);
  assert.equal((await row("select requested from group_ops.guests where id=$1",[places[0].id])).requested,true);
  assert.equal(groupRefund.finance_review_id,null);
  assert.equal(groupRefund.policy_authorized,true);
  assert.equal((await row("select group_pay.direct_refund_approved($1) as ready",[groupRefund.id])).ready,true);
  assert.equal((await row("select count(*) total from group_pay.refunds where charge_id=$1",[`ch_${provider}`])).total,"0");
  // The second seat uses the same charge but a later cancellation after its
  // own deadline. The first seat's captured price and pending refund stay frozen.
  await db.query("update group_pay.v1_place_terms set deadline=now()-interval '1 minute',forfeiture_cents=3000 where quote_id=$1 and guest_id=$2",
    [groupQuote.quote,places[0].id]);
  await asUser(customer);
  await db.query("select public.group_cancel_represented_place($1,$2)",[group.id,places[0].id]);
  await asUser(null);
  const reservations = (await db.query(`select b.guest_id,b.payer_id,b.fee_refund,b.principal_refund,j.cents
    from group_pay.v1_place_refund_basis b join group_pay.refund_jobs j on j.id=b.job_id
    where b.charge_id=$1`,[`ch_${provider}`])).rows;
  const second = reservations.find(item=>item.guest_id===places[0].id);
  assert.equal(reservations.length,2);
  assert.equal(second.payer_id,customer);
  assert.equal(second.fee_refund,0);
  assert.ok(reservations.reduce((sum,value)=>sum+value.cents,0)<=groupCheckout.cents);
  assert.equal(reservations.find(item=>item.guest_id===places[1].id).cents,groupRefund.cents);
  const privacy = (id,command) => row("select public.favored_v1_privacy_request($1,$2,'Synthetic review') data",[id,command]);
  const setAal = aal => db.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({ aal })]);
  await asUser(owner);
  await reject(() => privacy(customer,"review"),"42501");
  await setAal("aal2");
  assert.equal((await privacy(customer,"review")).data.blockers.open_cases,true);
  await privacy(customer,"confirm-identity");
  await reject(() => privacy(customer,"minimize-preferences"),"22023");
  await asUser(null);
  await db.query("update favored_legal.deletion_requests set recovery_until=now()-interval '1 second' where account_id=$1",[customer]);
  await asUser(owner);
  await reject(() => privacy(customer,"minimize-preferences"),"22023");
  await asUser(reviewer);
  await reject(() => privacy(customer,"review"),"42501");
  await asUser(outsider);
  await db.query("select public.favored_request_account_deletion()");
  assert.equal((await privacy(outsider,"withdraw")).data.status,"withdrawn");
  await db.query("select public.favored_request_account_deletion()");
  assert.equal((await privacy(outsider,"own-status")).data.status,"open");
  await asUser(owner);
  await privacy(outsider,"confirm-identity");
  await asUser(null);
  await db.query("update favored_legal.deletion_requests set recovery_until=now()-interval '1 second' where account_id=$1",[outsider]);
  await db.query("insert into platform_ops.customer_favorites(customer_id,business_id) values($1,$2)",[outsider,business]);
  await db.query("insert into platform_ops.notification_preferences(user_id,phone_e164,visit_followups) values($1,'+15555550123',true)",[outsider]);
  await asUser(owner);
  await privacy(outsider,"minimize-preferences");
  await reject(() => privacy(outsider,"minimize-preferences"),"22023");
  await asUser(null);
  assert.deepEqual(await row("select phone_e164,visit_followups from platform_ops.notification_preferences where user_id=$1",[outsider]),
    {phone_e164:null,visit_followups:false});
  assert.equal((await row("select count(*) total from platform_ops.customer_favorites where customer_id=$1",[outsider])).total,"0");
  assert.equal((await row("select count(*) total from auth.users where id=$1",[outsider])).total,"1");

  const media = await appointment(-100,{paid:false,state:"completed"});
  await db.query(`insert into booking_engine.v1_completion(booking_id,reported_at,finalized_at)
    values($1,now()-interval '100 days',now()-interval '99 days')`,[media.id]);
  const photo = randomUUID();
  await db.query("insert into trust_ops.messages(id,booking_id,author_id,author_role,body,attachment) values($1,$2,$3,'customer','Fixture photo',$1)",
    [photo,media.id,customer]);
  await db.query("insert into trust_ops.attachments(id,content_type,content,retention_until) values($1,'image/png',decode(repeat('01',12),'hex'),now()-interval '1 day')",[photo]);
  const eligible = async () => !!await row("select 1 from favored_legal.reference_retention_preview(100) where attachment_id=$1",[photo]);
  assert.equal(await eligible(),true);
  const hold = (await row("insert into favored_legal.holds(booking_id,reason,placed_by) values($1,'Fixture hold',$2) returning id",[media.id,owner])).id;
  assert.equal(await eligible(),false);
  await db.query("update favored_legal.holds set released_at=now(),released_by=$2 where id=$1",[hold,owner]);
  const mediaIssue = randomUUID();
  await db.query("insert into trust_ops.cases(id,booking_id,business_id,opened_by,kind) values($1,$2,$3,$4,'dispute')",
    [mediaIssue,media.id,business,customer]);
  assert.equal(await eligible(),false);
  await db.query("update trust_ops.cases set status='resolved' where id=$1",[mediaIssue]);
  assert.equal(await eligible(),true);
  assert.equal((await row("select has_function_privilege('beauty_sandbox_worker','platform_ops.purge_expired_attachments()','execute') can")).can,false);
  for (const role of ["anon","authenticated","beauty_sandbox_worker","beauty_notification_worker","service_role"]) {
    assert.deepEqual(await row(`select has_table_privilege($1,'platform_ops.reward_redemptions','insert,update,delete') write,
      has_function_privilege($1,'platform_ops.reserve_fixture_reward(uuid,uuid,uuid,uuid,text,text)','execute') reserve`, [role]),
    { write:false, reserve:false });
  }
  await asUser(owner);
  assert.ok((await row("select public.favored_v1_retention_preview() result")).result.eligible_batch>=1);
  await setAal("aal1");
  await reject(() => row("select public.favored_v1_retention_preview()"),"42501");
  if (saveRestoreFixture) await db.query("commit");
  console.log("Pass 2 SQL regression passed: entity publication, verified service and expiry, adult eligibility, cancellation and fee cents, idempotency, dispute scope, first free reschedule, consented recovery, no-show restrictions, studio blocks, credential reminders, shared group refund allocation, cash completion, loyalty, deletion intake, scoped guardian requests, dispute escalation, refund reconciliation, reliability restoration, group consent review, MFA privacy handling, and held-media retention preview.");
} finally {
  await db.query("rollback");
  await db.end();
}
