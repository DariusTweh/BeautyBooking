import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { connectLocalLedger } from "./payment-simulation-store.mjs";
import { one } from "../src/lib/stripe-sandbox/store.ts";
import { dispatchSandboxJob, queueTransfers } from "../src/lib/stripe-sandbox/worker.ts";

test("Pass D protects booking trust, human decisions, and final-balance-first payments", async (t) => {
  const db = await connectLocalLedger();
  const [owner, customer, outsider, support, verifier, finance] = Array.from({length:6},()=>randomUUID());
  const booking = randomUUID(), slug = "trust-fixture-"+booking.slice(0,8);
  let business, quote, refundCase, safetyCase, appealCase, message;
  const run = (sql,args=[]) => one(db,sql,args);
  const read = async (scope, target) => (await run("select public.trust_read($1,$2) as data",[scope,target??null])).data;
  const write = async (command,payload) => (await run("select public.trust_write($1,$2) as id",[command,{operation:randomUUID(),...payload}])).id;
  const admin = () => db.query("reset role");
  async function as(id, role="authenticated") {
    await admin();
    await db.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:id})]);
    await db.query(`set local role ${role}`);
  }
  async function denied(action, code="42501") {
    await db.query("savepoint denied");
    try { await assert.rejects(action,{code}); }
    finally { await db.query("rollback to savepoint denied; release savepoint denied"); }
  }
  try {
    await db.query("begin");
    await db.query("grant beauty_sandbox_worker to current_user");
    await db.query(`insert into auth.users(id,aud,role,email,email_confirmed_at) select id,'authenticated','authenticated',
      id::text||'@trust-fixture.example.test',now() from unnest($1::uuid[]) ids(id)`,[[owner,customer,outsider,support,verifier,finance]]);
    await db.query("insert into trust_ops.staff values ($1,'support'),($2,'verification'),($3,'finance')",[support,verifier,finance]);
    ({id:business} = await run(`insert into public.businesses(owner_id,slug,name,professional_name,city,region,timezone,visibility,status)
      values($1,$2,'Trust Fixture','Fixture Stylist','Des Moines','IA','UTC','public','published') returning id`,[owner,slug]));
    const {id:service}=await run(`insert into public.services(business_id,name,duration_minutes,labor_cents,materials_cents)
      values($1,'Twists',60,20000,0) returning id`,[business]);
    await db.query(`insert into public.availability_rules (business_id,weekday,opens,closes)
      select $1,w,0,1440 from generate_series(0,6) w`,[business]);
    await db.query("insert into stripe_sandbox.sellers(business_id,account_id,standard_after) values($1,$2,now())",
      [business,"acct_Trust"+booking.replaceAll("-","")]);
    const { starts }=await run("select ((now() at time zone 'UTC')::date + 2 + time '10:00') at time zone 'UTC' as starts");
    await as(customer);
    await db.query("select public.booking_request_create($1,$2,$3,$4,'',false)",[booking,slug,service,starts]);
    await as(owner);
    await db.query("select public.booking_quote_offer($1,$2,$3,60,20000,0,false)",[booking,randomUUID(),starts]);
    ({pending_quote_id:quote}=await run("select pending_quote_id from public.booking_requests where id=$1",[booking]));

    await t.test("booking messages and images stay with participants and notify once", async () => {
      await as(customer);
      await denied(()=>write("review",{target:booking,body:"Early",rating:5}));
      const operation=randomUUID(), image=Buffer.from("89504e470d0a1a0a0000000d49484452","hex").toString("base64");
      await denied(()=>write("message",{target:booking,body:"bad",mime:"image/png",content:"aGVsbG93b3JsZA=="}),"22023");
      message=await write("message",{target:booking,operation,body:"Original agreement note",mime:"image/png",content:image});
      await write("message",{target:booking,operation,body:"Retry may not rewrite original"});
      await as(owner);
      const page=await read("booking",booking);
      assert.equal(page.messages.length,1);
      assert.equal(page.messages[0].body,"Original agreement note");
      assert.equal((await read("attachment",message)).type,"image/png");
      assert.deepEqual((await read("notices")).map(({event_id})=>event_id),[message]);
      await write("notice_read",{target:message});
      assert.ok((await read("notices"))[0].read_at);
      await as(outsider);
      await denied(()=>read("booking",booking));
      await denied(()=>write("message",{target:booking,body:"Intrusion"}));
      assert.equal(await read("attachment",message),null);
      await denied(()=>db.query("select * from trust_ops.messages"));
    });

    await t.test("public verification is truthful, and the owner cannot self-approve", async () => {
      assert.deepEqual((await read("profile",slug)).statuses,{});
      await as(owner);
      for(const kind of ["license","identity","insurance"])
        await write("verification_request",{target:business,kind,body:"Approved external reference"});
      await denied(()=>write("verification_decide",{target:business,kind:"identity",outcome:"verified",body:"Self-review"}));
      await as(verifier);
      await write("verification_decide",{target:business,kind:"identity",outcome:"verified",body:"Verified with test evidence"});
      await write("verification_decide",{target:business,kind:"license",outcome:"exempt",scope:"IA natural braiding only",body:"Verified test scope"});
      await denied(()=>write("verification_decide",{target:business,kind:"insurance",outcome:"verified",scope:"Coverage",body:"No expiry"}),"22023");
      await as(null,"anon");
      const {statuses}=await read("profile",slug);
      assert.equal(statuses.identity.status,"verified");
      assert.deepEqual(statuses.license,{status:"exempt",scope:"IA natural braiding only"});
      assert.equal(statuses.insurance.status,"pending");
      await as(verifier);
      await write("verification_decide",{target:business,kind:"insurance",outcome:"verified",scope:"Test coverage only",expires:"2099-01-01",body:"Verified local fixture"});
      await admin();
      await db.query("update trust_ops.verifications set expires_at=now()-interval '1 day' where business_id=$1 and kind='insurance'",[business]);
      await as(null,"anon");
      const expired=(await read("profile",slug)).statuses.insurance;
      assert.deepEqual(expired,{status:"expired",scope:""});
      assert.doesNotMatch(JSON.stringify(statuses),/external reference|test evidence/);
      await denied(()=>read("queue"));
      await denied(()=>write("impersonation",{target:slug,body:"Not signed in"}));
    });

    await t.test("reports can be private and financial cases require a separate finance reviewer", async () => {
      await as(outsider);
      const report=await write("impersonation",{target:slug,body:"Public profile impersonation"});
      await as(owner);
      await denied(()=>read("case",report));
      safetyCase=await write("report",{target:booking,kind:"safety",body:"Private safety concern"});
      await as(customer);
      await denied(()=>read("case",safetyCase));
      refundCase=await write("report",{target:booking,kind:"refund",body:"Review the protected deposit"});
      await as(owner);
      assert.equal((await read("case",refundCase)).kind,"refund");
      await write("case_evidence",{target:refundCase,body:"Stylist evidence"});
      await as(support);
      assert.equal((await read("staff_case",refundCase)).canDecide,false);
      await denied(()=>write("case_decide",{target:refundCase,outcome:"resolve",body:"Unauthorized"}));
      await write("case_decide",{target:safetyCase,outcome:"resolve",body:"Reviewed by support"});
      await as(finance);
      await denied(()=>read("staff_case",safetyCase));
      await write("case_decide",{target:refundCase,outcome:"review",body:"A finance reviewer is reviewing this"});
      await admin();
      assert.equal((await run("select trust_ops.financial_hold($1) as active",[booking])).active,true);
    });

    await t.test("only settled final service funds take historical commission, and a case holds releases", async () => {
      await admin();
      await db.query("update public.booking_requests set created_at=(select commission_cutoff-interval '1 day' from stripe_sandbox.launch_policy) where id=$1", [booking]);
      const suffix = booking.replaceAll("-","");
      const deposit="ch_D"+suffix, final="ch_F"+suffix;
      const {id:attempt}=await run("select stripe_sandbox.prepare_checkout($1,$2,$3,'deposit') as id",[customer,booking,quote]);
      await db.query("select stripe_sandbox.apply_capture($1,$2,$3,5299,'usd')",[attempt,"pi_D"+suffix,deposit]);
      await db.query("update public.bookings set starts_at=now()-interval '2 hours',ends_at=now()-interval '1 hour' where id=$1",[booking]);
      await as(owner);
      await db.query("select public.booking_transition($1,'start','',null)",[booking]);
      await db.query("select public.booking_transition($1,'complete','',null)",[booking]);
      await admin();
      const {id:second}=await run("select stripe_sandbox.prepare_checkout($1,$2,$3,'balance') as id",[customer,booking,quote]);
      await db.query("select stripe_sandbox.apply_capture($1,$2,$3,15000,'usd')",[second,"pi_F"+suffix,final]);
      await db.query("insert into stripe_sandbox.evidence(booking_id,introduction_reference) values($1,'trusted fixture')",[booking]);
      for (const [id,gross,fee,status] of [[deposit,5299,184,"available"],[final,15000,465,"pending"]]) {
        await db.query("update stripe_sandbox.charges set balance_txn=$2 where id=$1",[id,"txn_"+id]);
        await db.query(`insert into stripe_sandbox.cash(account_id,transaction_id,source_id,kind,currency,gross,fee,net,availability,available_at)
          values('acct_TrustPlatform',$1,$2,'charge','usd',$3::bigint,$4::bigint,$3::bigint-$4::bigint,$5,now())`,["txn_"+id,id,gross,fee,status]);
      }
      const tx = {query: (sql,args)=>db.query(({begin:"savepoint release_worker",commit:"release savepoint release_worker",
        rollback:"rollback to savepoint release_worker; release savepoint release_worker"})[sql]??sql,args)};
      await queueTransfers(tx,booking);
      assert.equal(await run("select 1 from stripe_sandbox.transfers where charge_id=$1",[deposit]),undefined);
      await as(finance);
      await write("case_decide",{target:refundCase,outcome:"resolve",body:"No refund after verified evidence"});
      await admin();
      await db.query("set local role beauty_sandbox_worker");
      await queueTransfers(tx,booking);
      await queueTransfers(tx,booking);
      assert.deepEqual(await run("select amount,commission from stripe_sandbox.transfers where charge_id=$1",[deposit]),{amount:4826,commission:0});
      assert.equal(await run("select 1 from stripe_sandbox.transfers where charge_id=$1",[final]),undefined);
      await db.query("update stripe_sandbox.cash set availability='available' where transaction_id=$1",["txn_"+final]);
      await queueTransfers(tx,booking);
      assert.deepEqual(await run("select amount,commission from stripe_sandbox.transfers where charge_id=$1",[final]),{amount:11535,commission:3000});
      await as(customer);
      await write("review",{target:booking,rating:5,body:"Present for completed appointment"});
      await denied(()=>write("review",{target:booking,rating:1,body:"Duplicate"}),"23505");
      const reviews=(await read("profile",slug)).reviews;
      assert.equal(reviews.length,1);
      assert.equal(reviews[0].rating,5);
      assert.equal("author_id" in reviews[0],false);
    });

    await t.test("attribution appeals cannot silently reverse an assessed transfer; finance can enqueue one scoped refund", async () => {
      await as(owner);
      appealCase=await write("report",{target:booking,kind:"attribution",body:"Attribution assessment disputed"});
      await admin();
      const transfer=await run(`select j.* from stripe_sandbox.jobs j join stripe_sandbox.transfers t on t.job_id=j.id
        join stripe_sandbox.charges c on c.id=t.charge_id where c.booking_id=$1 and c.phase='balance'`,[booking]);
      await db.query("set local role beauty_sandbox_worker");
      await assert.rejects(dispatchSandboxJob(db,{},{},transfer),{type:"SandboxReviewPending"});
      await as(finance);
      await denied(()=>write("case_decide",{target:appealCase,outcome:"exclude_attribution",body:"Would change a reserved transfer"}),"22023");
      await write("case_decide",{target:appealCase,outcome:"resolve",body:"Retained for manual settlement reconciliation"});
      await as(customer);
      refundCase=await write("report",{target:booking,kind:"refund",body:"Refund of 200 cents requested"});
      await as(finance);
      const detail=await read("staff_case",refundCase);
      const charge=detail.refundable.find(item=>item.phase==="deposit");
      const operation=randomUUID();
      await denied(()=>write("case_decide",{target:refundCase,outcome:"refund",charge:charge.id,cents:5300,body:"Too much"}),"22023");
      await write("case_decide",{target:refundCase,operation,outcome:"refund",charge:charge.id,cents:200,body:"Verified adjustment"});
      await write("case_decide",{target:refundCase,operation,outcome:"refund",charge:charge.id,cents:200,body:"Retry"});
      assert.equal((await read("staff_case",refundCase)).status,"refund_queued");
      await admin();
      const job=await run("select input from stripe_sandbox.jobs where operation_key=$1",["refund:"+charge.id]);
      assert.equal(job.input.amount,200);
      assert.equal(job.input.reason,"human_case_refund");
      assert.equal((await run("select count(*)::int n from trust_ops.audit where action='case_refund' and subject=$1",[refundCase])).n,1);
      const durable = await run("select * from stripe_sandbox.jobs where operation_key=$1",["refund:"+charge.id]);
      const providerCharge = { id:charge.id, livemode:false, disputed:false, amount_refunded:0, amount_captured:5299 };
      const providerRefund = { id:"re_pass_d_"+booking, charge:charge.id, amount:200, status:"pending", metadata:{c2_job:durable.id} };
      const stripe = {
        charges:{retrieve:async()=>providerCharge},
        refunds:{create:async(params, options)=>{
          assert.equal(params.amount,200);
          assert.equal(options.idempotencyKey,"sandbox-job:"+durable.id);
          return providerRefund;
        }},
      };
      await db.query("set local role beauty_sandbox_worker");
      await dispatchSandboxJob(db,stripe,{platform:"acct_TrustPlatform"},durable);
      providerRefund.status="succeeded";
      providerCharge.amount_refunded=200;
      await dispatchSandboxJob(db,stripe,{platform:"acct_TrustPlatform"},{...durable,started_at:new Date()});
      await as(customer);
      const result=await read("case",refundCase);
      assert.equal(result.status,"refunded");
      assert.deepEqual(result.timeline.filter(row=>row.kind==="refund").map(row=>row.status),["pending","succeeded"]);
      assert.equal((await read("notices")).filter(notice=>notice.subject===refundCase).length,4);

    });
  } finally {
    await db.query("rollback");
    await db.end();
  }
});
