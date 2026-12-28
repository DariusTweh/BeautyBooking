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
      (recipient,channel,purpose,dedupe_key,payload,status,attempts,next_attempt_at)
      select id,'email','confirmation','phase5-delivery-fixture','{}'::jsonb,'sending',1,now()-interval '1 day'
      from auth.users limit 1 returning id`);
    assert.ok(job);
    const reference = "phase5-resend-fixture";
    const receipt = (id,type,occurred) => db.query("select platform_ops.notification_apply_delivery('resend',$1,$2,$3,$4) as received",
      [id,type,{provider_id:reference},occurred]);
    const state = async () => (await db.query("select status from platform_ops.notification_outbox where id=$1", [job.id])).rows[0].status;
    await db.query("select platform_ops.notification_mark_failed($1,'temporary transport failure')", [job.id]);
    assert.equal(await state(),"failed");
    await db.query("update platform_ops.notification_outbox set next_attempt_at=now()-interval '1 day' where id=$1", [job.id]);
    const {rows: claims}=await db.query("select * from platform_ops.notification_claim(100)");
    const claim=claims.find(row=>row.id===job.id);
    assert.ok(claim);
    assert.equal(claim.attempts,2);
    await receipt("phase5-delivered","email.delivered","2026-12-01T15:00:00Z");
    assert.equal(await state(),"sending");
    await db.query("select platform_ops.notification_mark_sent($1,$2)", [job.id,reference]);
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
    const {rows: [staff]} = await db.query(`select u.id from auth.users u
      where u.email_confirmed_at is not null and not u.is_anonymous
        and not exists(select from trust_ops.staff s where s.user_id=u.id) limit 1`);
    assert.ok(staff);
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({sub:staff.id})]);
    await db.query("set local role authenticated");
    await db.query("savepoint unauthorized");
    await assert.rejects(db.query("select public.favored_hq_overview(30)"), {code:"42501"});
    await db.query("rollback to savepoint unauthorized");
    await db.query("reset role");
    await db.query("insert into trust_ops.staff(user_id,role) values($1,'support')", [staff.id]);
    await db.query("set local role authenticated");
    const overview=async()=> (await db.query("select public.favored_hq_overview(30) as value")).rows[0].value;
    assert.equal((await overview()).sandbox_finance,null);
    const totals=(await overview()).activity;
    assert.ok(totals.registered_stylists>=totals.published_profiles);
    await db.query("savepoint invalid_range");
    await assert.rejects(db.query("select public.favored_hq_overview(31)"), {code:"22023"});
    await db.query("rollback to savepoint invalid_range");
    await db.query("reset role");
    await db.query("insert into trust_ops.staff(user_id,role) values($1,'finance')", [staff.id]);
    await db.query("set local role authenticated");
    assert.equal(typeof (await overview()).sandbox_finance.platform_fee_gross,"number");
  } finally {
    await db.query("rollback");
  }
  console.log(JSON.stringify({ operational_tables: tableNames.length, private_bucket: storageEnabled, retention_trigger: true, finance_worker_grants: true, restricted_notification_role: true }));
} finally {
  await db.end();
}
