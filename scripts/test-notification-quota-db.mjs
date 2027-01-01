import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { connectLocalLedger } from "./payment-simulation-store.mjs";

const id=()=>randomUUID();

test("provider quota pause preserves retryable email outbox rows without false delivery",async()=>{
  const db=await connectLocalLedger();
  const recipient=id();
  try {
    await db.query("begin");
    await db.query("delete from platform_ops.notification_provider_pauses where channel='email'");
    await db.query(`insert into auth.users(id,aud,role,email,email_confirmed_at)
      values($1,'authenticated','authenticated',$2,now())`,[recipient,`${recipient}@quota-fixture.example.test`]);
    const first=(await db.query(`insert into platform_ops.notification_outbox(recipient,channel,purpose,dedupe_key,payload)
      values($1,'email','confirmation',$2,'{}') returning id`,[recipient,`quota:${id()}`])).rows[0].id;
    const second=(await db.query(`insert into platform_ops.notification_outbox(recipient,channel,purpose,dedupe_key,payload)
      values($1,'email','confirmation',$2,'{}') returning id`,[recipient,`quota:${id()}`])).rows[0].id;
    await db.query("update platform_ops.notification_outbox set attempts=2 where id=any($1::uuid[])",[[first,second]]);
    assert.equal((await db.query(`select has_function_privilege('beauty_notification_worker',
      'platform_ops.notification_pause_provider(text,timestamptz,text)','execute') ok`)).rows[0].ok,true);
    const claimed=(await db.query("select * from platform_ops.notification_claim(2)")).rows;
    assert.equal(claimed.length,2);
    assert.deepEqual(new Set(claimed.map(row=>row.id)),new Set([first,second]));
    const resume=new Date(Date.now()+24*60*60*1000);
    await db.query("select platform_ops.notification_mark_failed($1,$2)",[first,"Resend daily quota exhausted (HTTP 429)"]);
    await db.query("select platform_ops.notification_pause_provider($1,$2,$3)",["email",resume,"Resend daily sending allowance exhausted"]);
    await db.query("select platform_ops.notification_defer_claims($1,$2)",[[second],resume]);
    const paused=(await db.query(`select id,status,attempts,provider_id,next_attempt_at,last_error
      from platform_ops.notification_outbox where id=any($1::uuid[]) order by id`,[[first,second]])).rows;
    assert.ok(paused.every(row=>["queued","failed"].includes(row.status)));
    assert.ok(paused.every(row=>row.provider_id===null));
    assert.equal(paused.find(row=>row.id===second).next_attempt_at>=resume,true);
    assert.equal(paused.find(row=>row.id===first).attempts,3);
    assert.equal(paused.find(row=>row.id===second).attempts,2);
    assert.equal((await db.query("select count(*)::int n from platform_ops.notification_outbox where id=any($1::uuid[]) and status='sent'",[[first,second]])).rows[0].n,0);
    assert.equal((await db.query("select count(*)::int n from platform_ops.notification_claim(2)")).rows[0].n,0);
    await db.query("update platform_ops.notification_outbox set next_attempt_at=now() where id=any($1::uuid[])",[[first,second]]);
    await db.query("update platform_ops.notification_provider_pauses set paused_until=now()-interval '1 second' where channel='email'");
    const retry=(await db.query("select * from platform_ops.notification_claim(2)")).rows;
    assert.equal(retry.length,2);
    assert.ok(retry.every(row=>row.provider_id===null));
  } finally {
    await db.query("rollback");
    await db.end();
  }
});
