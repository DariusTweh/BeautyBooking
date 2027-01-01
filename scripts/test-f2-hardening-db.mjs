import assert from "node:assert/strict";
import { connectLocalLedger } from "./payment-simulation-store.mjs";

const db = await connectLocalLedger();
try {
  const tableNames = ["notification_delivery_events", "operational_alerts", "finance_executions"];
  const tables = await db.query(`select schemaname,tablename,rowsecurity from pg_tables
    where schemaname='platform_ops' and tablename=any($1::text[])`, [tableNames]);
  assert.equal(tables.rows.length, tableNames.length);
  assert.ok(tables.rows.every(row => row.rowsecurity), "F2 operational tables must have RLS enabled");

  const storageEnabled = (await db.query("select to_regclass('storage.buckets') is not null as enabled")).rows[0].enabled;
  if (storageEnabled) {
    const bucket = await db.query(`select id,public,file_size_limit,allowed_mime_types from storage.buckets where id='booking-attachments'`);
    assert.equal(bucket.rows.length, 1);
    assert.equal(bucket.rows[0].public, false);
    assert.equal(Number(bucket.rows[0].file_size_limit), 2_097_152);
    assert.deepEqual(bucket.rows[0].allowed_mime_types.sort(), ["image/jpeg", "image/png"]);
    const policy = await db.query(`select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='f2_booking_attachment_read'`);
    assert.equal(policy.rowCount, 1, "private attachment read policy missing");
  }
  const trigger = await db.query(`select 1 from pg_trigger where tgname='f1_attachment_metadata' and not tgisinternal`);
  assert.equal(trigger.rowCount, 1, "attachment retention trigger missing");

  const grants = await db.query(`select has_function_privilege('beauty_sandbox_worker','platform_ops.claim_finance_execution(integer)','execute') as claim,
    has_function_privilege('beauty_sandbox_worker','platform_ops.finish_finance_execution(uuid,text,text,text)','execute') as finish,
    has_function_privilege('authenticated','platform_ops.queue_finance_execution(uuid)','execute') as queue,
    has_function_privilege('beauty_notification_worker','platform_ops.notification_claim(integer)','execute') as notification_claim,
    has_function_privilege('beauty_notification_worker','platform_ops.notification_mark_sent(uuid,text)','execute') as notification_sent,
    has_function_privilege('beauty_notification_worker','platform_ops.notification_mark_failed(uuid,text)','execute') as notification_failed,
    has_function_privilege('beauty_notification_worker','platform_ops.notification_apply_delivery(text,text,text,jsonb,timestamptz)','execute') as notification_delivery,
    has_function_privilege('beauty_notification_worker','platform_ops.notification_suppress_staging(uuid,integer)','execute') as staging_suppress,
    has_function_privilege('authenticated','platform_ops.notification_suppress_staging(uuid,integer)','execute') as user_suppress,
    has_table_privilege('beauty_notification_worker','platform_ops.notification_outbox','select') as notification_table_select,
    has_table_privilege('beauty_notification_worker','auth.users','select') as auth_table_select`);
  assert.deepEqual(grants.rows[0], {
    claim: true, finish: true, queue: true,
    notification_claim: true, notification_sent: true, notification_failed: true,
    notification_delivery: true, staging_suppress: true, user_suppress: false, notification_table_select: false, auth_table_select: false,
  });
  await db.query("begin");
  try {
    const { rows: [job] } = await db.query(`insert into platform_ops.notification_outbox
      (recipient,channel,purpose,dedupe_key,payload,status,attempts)
      select id,'email','confirmation','phase5-suppression-fixture','{}'::jsonb,'sending',2
      from auth.users limit 1 returning id`);
    assert.ok(job, "the local fixture requires a seeded Auth user");
    await db.query("select platform_ops.notification_suppress_staging($1,1)", [job.id]);
    assert.equal((await db.query("select status from platform_ops.notification_outbox where id=$1", [job.id])).rows[0].status, "sending");
    await db.query("select platform_ops.notification_suppress_staging($1,2)", [job.id]);
    assert.equal((await db.query("select status from platform_ops.notification_outbox where id=$1", [job.id])).rows[0].status, "suppressed");
  } finally {
    await db.query("rollback");
  }
  await db.query("begin");
  try {
    const { rows: [job] } = await db.query(`insert into platform_ops.notification_outbox
      (recipient,channel,purpose,dedupe_key,payload,status,attempts,next_attempt_at,created_at)
      select id,'email','confirmation','phase5-delivery-fixture','{}'::jsonb,'sending',1,now()-interval '1 day','2000-01-01'
      from auth.users limit 1 returning id`);
    assert.ok(job);
    const reference = "phase5-resend-fixture";
    const receipt = (id,type,occurred) => db.query("select platform_ops.notification_apply_delivery('resend',$1,$2,$3,$4) as received",
      [id,type,{provider_id:reference},occurred]);
    const state = async () => (await db.query("select status from platform_ops.notification_outbox where id=$1", [job.id])).rows[0].status;
    await db.query("select platform_ops.notification_mark_failed($1,'temporary transport failure')", [job.id]);
    assert.equal(await state(),"failed");
    await db.query("update platform_ops.notification_outbox set next_attempt_at=now()-interval '1 day' where id=$1", [job.id]);
    const {rows: [claim]}=await db.query("select * from platform_ops.notification_claim(1)");
    assert.equal(claim,undefined,"quota pause must suppress retries without changing the failed record");
    assert.equal(await state(),"failed");
    // Model a provider acceptance that happened before the quota pause, then
    // verify its authenticated delivery webhook can still reconcile it.
    await db.query("update platform_ops.notification_outbox set status='sending',provider_id=$2 where id=$1",[job.id,reference]);
    await db.query("select platform_ops.notification_mark_sent($1,$2)", [job.id,reference]);
    await receipt("phase5-delivered","email.delivered","2026-12-01T15:00:00Z");
    assert.equal(await state(),"delivered");
    assert.equal((await receipt("phase5-delivered","email.delivered","2026-12-01T15:00:00Z")).rows[0].received,null);
    await receipt("phase5-stale-failure","email.failed","2026-12-01T14:00:00Z");
    await receipt("phase5-opened","email.opened","2026-12-01T16:00:00Z");
    assert.equal(await state(),"delivered");
    await receipt("phase5-complaint","email.complained","2026-12-01T17:00:00Z");
    assert.equal(await state(),"failed");
    assert.ok(!(await db.query("select * from platform_ops.notification_claim(100)")).rows.some(row=>row.id===job.id));
    assert.equal((await db.query("select count(*)::int as n from platform_ops.notification_delivery_events where outbox_id=$1", [job.id])).rows[0].n,4);
  } finally {
    await db.query("rollback");
  }
  await db.query("begin");
  try {
    const {rows: [staff]} = await db.query(`insert into auth.users(id,aud,role,email,email_confirmed_at)
      values(gen_random_uuid(),'authenticated','authenticated','hq-role-regression@example.test',now()) returning id`);
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({sub:staff.id})]);
    await db.query("set local role authenticated");
    await db.query("savepoint unauthorized");
    await assert.rejects(db.query("select public.favored_hq_overview(30)"), {code:"42501"});
    await db.query("rollback to savepoint unauthorized");
    await assert.rejects(db.query("select public.favored_hq_lookup('stylist','Desert Braid')"), {code:"42501"});
    await db.query("rollback to savepoint unauthorized");
    await db.query("reset role");
    await db.query("insert into trust_ops.staff(user_id,role) values($1,'support')", [staff.id]);
    await db.query("set local role authenticated");
    const health=async()=> (await db.query("select public.favored_hq_operations('health') as value")).rows[0].value;
    assert.ok((await health()).activation["business profiles"]>0);
    assert.equal(typeof (await health()).queues["unprocessed Stripe events"],"number");
    assert.equal((await health()).treasury,null);
    assert.ok(Array.isArray((await health()).failed_jobs));
    await assert.rejects(db.query("select public.favored_hq_operations('dispute','dp_unknown')"), {code:"42501"});
    await db.query("rollback to savepoint unauthorized");
    await db.query("reset role");
    await db.query("insert into trust_ops.staff(user_id,role) values($1,'support')", [staff.id]);
    await db.query("set local role authenticated");
    const overview=async()=> (await db.query("select public.favored_hq_overview(30) as value")).rows[0].value;
    assert.equal((await overview()).sandbox_finance,null);
    const directory=(await db.query("select public.favored_hq_lookup('stylist','Desert Braid') as data")).rows[0].data;
    assert.ok(directory.find(item=>item.name==="Desert Braid Studio"));
    const totals=(await overview()).activity;
    assert.ok(totals.registered_stylists>=totals.published_profiles);
    await db.query("savepoint invalid_range");
    await assert.rejects(db.query("select public.favored_hq_overview(31)"), {code:"22023"});
    await db.query("rollback to savepoint invalid_range");
    await db.query("reset role");
    await db.query("insert into trust_ops.staff(user_id,role) values($1,'finance')", [staff.id]);
    await db.query("set local role authenticated");
    assert.equal(typeof (await overview()).sandbox_finance.platform_fee_gross,"number");
    assert.equal(typeof (await health()).treasury.fixture_cash_remaining,"number");
  } finally {
    await db.query("rollback");
  }
  await db.query("begin");
  try {
    const data=(await db.query(`select b.id as studio,b.owner_id
      from public.businesses b order by b.created_at limit 1`)).rows[0];
    const fixture = async (status, expired, hasReview) => {
      const {rows:[event]} = await db.query(`insert into group_ops.events(id,business_id,organizer_id,title,occasion,timezone,proposed_start,status)
        values(gen_random_uuid(),$1,$2,'Retention regression','family','UTC',now()-interval '60 days',$3) returning id`,
        [data.studio,data.owner_id,status]);
      const {rows:[guest]} = await db.query(`insert into group_ops.guests(id,event_id,name,requested_service,position)
        values(gen_random_uuid(),$1,'Fixture guest','{}',1) returning id`, [event.id]);
      const {rows:[image]} = await db.query(`insert into group_ops.reference_images(event_id,guest_id,added_by,mime,content,expires_at)
        values($1,$2,$3,'image/png',decode('89504e470d0a1a0a','hex'),now()+make_interval(days=>$4)) returning id`,
        [event.id,guest.id,data.owner_id,expired?-1:1]);
      if(hasReview) await db.query(`insert into platform_ops.finance_reviews(id,event_id,subject_kind,subject_id,requested_by,requested_cents,reason)
        values(gen_random_uuid(),$1,'group_refund','retention-review',$2,100,'Keep evidence')`,[event.id,data.owner_id]);
      return image.id;
    };
    const expired=await fixture("cancelled",true,false);
    const active=await fixture("requested",true,false);
    const review=await fixture("cancelled",true,true);
    const fresh=await fixture("cancelled",false,false);
    const count = async (dryRun) => (await db.query("select platform_ops.purge_expired_group_references(100,$1) as count",[dryRun])).rows[0].count;
    const photos = async () => (await db.query("select id from group_ops.reference_images where id=any($1)", [[expired,active,review,fresh]])).rows.map(row=>row.id);
    assert.ok(await count(true)>=1);
    assert.equal((await photos()).length,4);
    assert.ok(await count(false)>=1);
    assert.deepEqual(new Set(await photos()),new Set([active,review,fresh]));
    const privilege=(await db.query(`select has_function_privilege('authenticated','platform_ops.purge_expired_group_references(integer,boolean)','execute') as app,
      has_function_privilege('beauty_sandbox_worker','platform_ops.purge_expired_group_references(integer,boolean)','execute') as worker`)).rows[0];
    assert.deepEqual(privilege,{ app:false, worker:true });
  } finally {
    await db.query("rollback");
  }
  await db.query("begin");
  try {
    const { rows: [studio] } = await db.query("select id,owner_id from public.businesses limit 1");
    assert.ok(studio);
    await db.query("update auth.users set email_confirmed_at=coalesce(email_confirmed_at,now()) where id=$1", [studio.owner_id]);
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({sub:studio.owner_id})]);
    await db.query("set local role authenticated");
    const {rows:[row]}=await db.query("select public.trust_read('professional',$1) as value",[studio.id]);
    assert.ok(Array.isArray(row.value.restrictedCases));
  } finally {
    await db.query("rollback");
  }
  console.log(JSON.stringify({ operational_tables: tableNames.length, private_bucket: storageEnabled, retention_trigger: true, finance_worker_grants: true, restricted_notification_role: true }));
} finally {
  await db.end();
}
