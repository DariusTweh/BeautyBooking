import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { connectLocalLedger } from "./payment-simulation-store.mjs";
import { one } from "../src/lib/stripe-sandbox/store.ts";

const id = () => randomUUID();
async function role(db, user) {
  await db.query("reset role");
  await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user })]);
  await db.query("set local role authenticated");
}
async function write(db, operation, data) {
  return (await one(db, "select public.group_write($1,$2) as value", [operation, { operation: id(), ...data }])).value;
}
async function rejects(db, run, code) {
  await db.query("savepoint expected_rejection");
  try { await assert.rejects(run, { code }); }
  finally { await db.query("rollback to savepoint expected_rejection; release savepoint expected_rejection"); }
}

test("E2.5 frozen cancellation outcomes, immediate balance and external settlement boundaries", async t => {
  const db = await connectLocalLedger();
  const [owner, organizer, guest, outsider] = Array.from({ length: 4 }, id);
  const slug = `e25-policy-${owner.slice(0, 8)}`;
  try {
    await db.query("begin");
    await db.query(`insert into auth.users(id,aud,role,email,email_confirmed_at)
      select u,'authenticated','authenticated',u::text||'@e25.example.test',now() from unnest($1::uuid[]) u`,
    [[owner, organizer, guest, outsider]]);
    const { id: business } = await one(db, `insert into public.businesses(owner_id,slug,name,professional_name,city,region,timezone,visibility,status)
      values($1,$2,'E2.5 Policy Fixture','Policy Stylist','Des Moines','IA','UTC','public','published') returning id`, [owner, slug]);
    const { id: service } = await one(db, `insert into public.services(business_id,name,duration_minutes,buffer_minutes,labor_cents)
      values($1,'Policy service',50,10,15000) returning id`, [business]);
    await db.query("insert into public.availability_rules(business_id,weekday,opens,closes) select $1,w,0,1440 from generate_series(0,6) w", [business]);
    await db.query("insert into stripe_sandbox.sellers(business_id,account_id,standard_after) values($1,$2,now())",
      [business, `acct_E25${id().replaceAll("-", "")}`]);

    const fixture = async (hours, title, guestCount = 2) => {
      const starts = new Date(Math.ceil((Date.now() + hours * 3600000) / 900000) * 900000);
      const start = starts.toISOString().slice(0, 16);
      await role(db, organizer);
      const event = (await write(db, "create", { slug, private: false, title, occasion: "other", start,
        guests: Array.from({ length: guestCount }, (_, index) => ({ name: `Place ${index + 1}`, service })) })).id;
      await role(db, owner);
      const view = (await one(db, "select public.group_read('event',$1,false) as value", [event])).value;
      const quote = (await write(db, "offer", { id: event, revision: view.revision, start,
        terms: "Full deposit and protection refund at least 24 hours before start; late changes require review.",
        items: view.guests.map(g => ({ guest: g.id, duration: 50, buffer: 10, labor: 15000, materials: 0 })) })).quote;
      await role(db, organizer);
      await write(db, "accept", { id: event, quote });
      await db.query("reset role");
      const places = (await db.query("select id from group_ops.guests where event_id=$1 order by position", [event])).rows.map(x => x.id);
      await db.query("update group_ops.guests set guest_user=$2 where id=$1", [places[0], guest]);
      await role(db, organizer);
      const checkout = (await one(db, "select public.group_payment_prepare($1,'deposit') as value", [event])).value;
      await db.query("reset role");
      const session = `cs_test_${checkout.id.replaceAll("-", "")}`;
      await db.query("update group_pay.checkouts set session_id=$2,state='open' where id=$1", [checkout.id, session]);
      assert.equal((await one(db, "select group_pay.apply_capture($1,$2,$3,$4,$5) as state",
        [checkout.id, session, `pi_${checkout.id.replaceAll("-", "")}`, `ch_${checkout.id.replaceAll("-", "")}`, checkout.cents])).state, "accepted");
      assert.equal(checkout.cents, guestCount * 5000 + 1299);
      assert.equal((await one(db, "select state from group_pay.plans where quote_id=$1", [quote])).state, "confirmed");
      return { event, quote, places, checkout, starts };
    };

    await t.test("stylist cancellation refunds deposit and one event fee", async () => {
      const f = await fixture(168, "Stylist cancellation");
      await role(db, owner);
      await write(db, "cancel", { id: f.event });
      await db.query("reset role");
      const row = await one(db, "select outcome,status,deposit_cents,fee_cents from group_pay.cancellation_cases where event_id=$1 and guest_id is null", [f.event]);
      assert.deepEqual([row.outcome, row.status, row.deposit_cents, row.fee_cents], ["stylist_full_refund", "refund_queued", 10000, 1299]);
      const totals = await one(db, "select sum(cents)::integer cents,count(*)::integer jobs from group_pay.refund_jobs where source_quote=$1 and status='queued'", [f.quote]);
      assert.deepEqual([totals.cents, totals.jobs], [11299, 3]);
    });
    await t.test("timely organizer cancellation refunds deposit and one event fee", async () => {
      const f = await fixture(192, "Timely organizer cancellation");
      await role(db, organizer);
      await write(db, "cancel", { id: f.event });
      await db.query("reset role");
      const row = await one(db, "select outcome,status from group_pay.cancellation_cases where event_id=$1 and guest_id is null", [f.event]);
      assert.deepEqual([row.outcome, row.status], ["customer_timely_full_refund", "refund_queued"]);
      assert.equal((await one(db, "select sum(cents)::integer cents from group_pay.refund_jobs where source_quote=$1", [f.quote])).cents, 11299);
    });
    await t.test("late organizer cancellation is held for human review", async () => {
      const f = await fixture(12, "Late organizer cancellation");
      await role(db, organizer);
      await write(db, "cancel", { id: f.event });
      await db.query("reset role");
      const row = await one(db, "select outcome,status from group_pay.cancellation_cases where event_id=$1 and guest_id is null", [f.event]);
      assert.deepEqual([row.outcome, row.status], ["customer_late_review", "pending_human_review"]);
      assert.equal((await one(db, "select count(*)::integer n from group_pay.refund_jobs where source_quote=$1", [f.quote])).n, 0);
    });
    for (const [hours, outcome, refundStatus] of [[240, "guest_timely_refund", "queued"], [16, "guest_late_review", "review"]]) {
      await t.test(`${outcome} preserves other guest prices and the one fee`, async () => {
        const f = await fixture(hours, outcome, 3);
        await role(db, guest);
        await write(db, "guest_cancel", { id: f.event });
        await role(db, organizer);
        const before = (await one(db, "select public.group_read('event',$1,false) as value", [f.event])).value;
        await write(db, "revise", { id: f.event, revision: before.revision,
          start: f.starts.toISOString().slice(0, 16),
          guests: before.guests.filter(g => g.requested).map(g => ({ id: g.id, name: g.name,
            service: g.service, intake: g.intake })) });
        await role(db, owner);
        const changed = (await one(db, "select public.group_read('event',$1,false) as value", [f.event])).value;
        const replacement = (await write(db, "offer", { id: f.event, revision: changed.revision,
          start: f.starts.toISOString().slice(0, 16), terms: "Revised group cancellation quote",
          items: changed.guests.filter(g => g.requested).map(g => ({ guest: g.id, duration: 50,
            buffer: 10, labor: 15000, materials: 0 })) })).quote;
        await role(db, organizer);
        await write(db, "accept", { id: f.event, quote: replacement });
        await db.query("reset role");
        const result = await one(db, "select outcome,status,deposit_cents from group_pay.cancellation_cases where event_id=$1 and guest_id=$2", [f.event, f.places[0]]);
        assert.deepEqual([result.outcome, result.status, result.deposit_cents],
          [outcome, refundStatus === "queued" ? "refund_queued" : "pending_human_review", 5000]);
        const refund = await one(db, "select cents,status from group_pay.refund_jobs where source_quote=$1 and guest_id=$2", [replacement, f.places[0]]);
        assert.deepEqual([refund.cents, refund.status], [5000, refundStatus]);
        assert.equal((await one(db, "select group_pay.paid($1,null,'protection') as cents", [f.event])).cents, 1299);
        assert.equal((await one(db, "select group_pay.paid($1,$2,'deposit') as cents", [f.event, f.places[1]])).cents, 5000);
      });
    }
    await t.test("external final balance needs stylist report and organizer confirmation", async () => {
      const f = await fixture(216, "External balance authorization");
      await role(db, outsider);
      await rejects(db, () => db.query("select public.group_payment_external($1,$2,'report')", [f.event, f.places[0]]), "42501");
      await role(db, owner);
      await rejects(db, () => db.query("select public.group_payment_external($1,$2,'report')", [f.event, f.places[0]]), "42501");
      await db.query("reset role");
      assert.equal((await one(db, "select policy_version from group_pay.policies where quote_id=$1", [f.quote])).policy_version, "pilot_24h");
      assert.equal((await one(db, "select group_pay.paid($1,$2,'balance') as cents", [f.event, f.places[0]])).cents, 0);
      // Completion is deliberately disallowed before the named place ends.
      await role(db, owner);
      await rejects(db, () => db.query("select public.group_payment_complete($1,$2)", [f.event, f.places[0]]), "42501");
      await db.query("reset role");
      await db.query(`insert into group_pay.marketplace_evidence(event_id,introduction_reference,qualified,earlier_or_direct_relationship)
        values($1,$2,true,false)`, [f.event, `e25-${f.event}`]);
      await role(db, organizer);
      const payment = (await one(db, "select public.group_payment_read($1) as value", [f.event])).value;
      assert.equal(payment.externalAllowed, false);
      await db.query("reset role");
    });
  } finally { await db.query("rollback"); await db.end(); }
});
