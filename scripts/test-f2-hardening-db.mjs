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
  console.log(JSON.stringify({ operational_tables: tableNames.length, private_bucket: storageEnabled, retention_trigger: true, finance_worker_grants: true, restricted_notification_role: true }));
} finally {
  await db.end();
}
