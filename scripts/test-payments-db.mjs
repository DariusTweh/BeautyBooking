import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { replayPaymentSimulation } from "../src/lib/payments/simulation.ts";
import { exampleEvents } from "./payment-simulation-example.mjs";
import { appendSimulationEvents, connectLocalLedger, loadHeldBookingQuote, readSimulation } from "./payment-simulation-store.mjs";

async function denied(db, statement, values, code) {
  await db.query("savepoint denied_operation");
  await assert.rejects(db.query(statement, values), { code });
  await db.query("rollback to savepoint denied_operation");
  await db.query("release savepoint denied_operation");
}

test("real PostgreSQL persists and reconciles immutable balanced journal entries across replay", async () => {
  const db = await connectLocalLedger();
  const id = randomUUID();
  try {
    const result = await appendSimulationEvents(db, id, exampleEvents);
    assert.equal(result.reconciliation.netCents, 0);
    assert.deepEqual(await readSimulation(db, id), result);
    assert.deepEqual(await appendSimulationEvents(db, id, exampleEvents), result);
    await assert.rejects(appendSimulationEvents(db, id, [{ ...exampleEvents[0], customerId: "different-customer" }]), /different content/);
    assert.deepEqual(await readSimulation(db, id), result);
    const { rows: [balance] } = await db.query(`select sum((line->>'cents')::bigint)::text as net
      from finance_sim.journal j cross join lateral jsonb_array_elements(j.legs) as parts(line)
      where j.simulation_id=$1`, [id]);
    assert.equal(balance.net, "0");

    await db.query("begin");
    const entry = result.journal[0];
    await denied(db, "update finance_sim.journal set kind='fake' where simulation_id=$1", [id], "55000");
    await denied(db, "delete from finance_sim.deliveries where simulation_id=$1", [id], "55000");
    await denied(db, "update finance_sim.simulations set mode='live' where id=$1", [id], "55000");
    for (const malformed of [
      [{ account: "asset", scope: "A", cents: 200 }, { account: "debt", scope: "A", cents: -199 }],
      [{ account: "asset", scope: "A", cents: 1.2 }, { account: "debt", scope: "A", cents: -1.2 }],
      [{ account: "asset", cents: 10 }, { account: "debt", scope: "A", cents: -10 }],
    ]) {
      await denied(db, "insert into finance_sim.journal values ($1,$2,99,$3,'bad_entry','charge',$4::jsonb)",
        [id, entry.eventId, entry.at, JSON.stringify(malformed)], "23514");
    }
    await db.query("rollback");
  } finally {
    await db.end();
  }
});

test("finance tables are inaccessible to anon, authenticated and service_role and have RLS", async () => {
  const db = await connectLocalLedger();
  try {
    await db.query("begin");
    const { rows } = await db.query(`select relname, relrowsecurity from pg_class
      where relnamespace = 'finance_sim'::regnamespace and relkind='r'`);
    assert.equal(rows.length, 3);
    assert.ok(rows.every((row) => row.relrowsecurity));
    for (const role of ["anon", "authenticated", "service_role"]) {
      await db.query(`set local role ${role}`);
      for (const table of ["simulations", "deliveries", "journal"]) {
        await denied(db, `select * from finance_sim.${table}`, [], "42501");
      }
      await db.query("reset role");
    }
    await db.query("rollback");
  } finally {
    await db.end();
  }
});

test("parallel receipt delivery and instant acceptance cannot post or reserve the same money twice", async () => {
  const [a, b] = await Promise.all([connectLocalLedger(), connectLocalLedger()]);
  const id = randomUUID();
  try {
    const settled = exampleEvents.findIndex((event) => event.id === "provider-later") + 1;
    await Promise.all([
      appendSimulationEvents(a, id, exampleEvents.slice(0, settled)),
      appendSimulationEvents(b, id, exampleEvents.slice(0, settled)),
    ]);
    const prepared = await appendSimulationEvents(a, id, [
      { id: "parallel-q1", type: "payout.instant_quote", at: "2027-01-02T14:02:00Z", businessId: "demo-studio", quoteId: "q1", grossCents: 14535 },
      { id: "parallel-q2", type: "payout.instant_quote", at: "2027-01-02T14:02:00Z", businessId: "demo-studio", quoteId: "q2", grossCents: 14535 },
    ]);
    assert.equal(prepared.cashoutQuotes.length, 2);
    await Promise.all([
      appendSimulationEvents(a, id, [{ id: "parallel-consent1", type: "payout.instant_accept", at: "2027-01-02T14:03:00Z",
        businessId: "demo-studio", quoteId: "q1", payoutId: "p1" }]),
      appendSimulationEvents(b, id, [{ id: "parallel-consent2", type: "payout.instant_accept", at: "2027-01-02T14:03:00Z",
        businessId: "demo-studio", quoteId: "q2", payoutId: "p2" }]),
    ]);
    const view = await readSimulation(a, id);
    assert.equal(view.payouts.filter((row) => row.method === "instant").length, 1);
    assert.equal(view.sellers[0].inTransitCents, 14535);
    assert.equal(view.sellers[0].availableCents, 0);
    assert.equal(view.journal.filter((row) => row.kind === "charge_capture").length, 2);
    assert.equal(view.reconciliation.netCents, 0);
    assert.equal(Object.values(view.outcomes).filter(({ status }) => status === "rejected").length, 1);
  } finally {
    await Promise.all([a.end(), b.end()]);
  }
});

test("an out-of-order provider event survives a reload and posts once when its prerequisite is committed", async () => {
  const db = await connectLocalLedger();
  const id = randomUUID();
  try {
    const beforeCapture = exampleEvents.slice(0, 3);
    const deferred = { id: "deferred-settlement", at: "2027-01-02T09:02:00Z", type: "payment.settled", chargeId: "deposit-charge" };
    const waiting = await appendSimulationEvents(db, id, [...beforeCapture, deferred]);
    assert.equal(waiting.outcomes[deferred.id].status, "deferred");
    assert.deepEqual(await readSimulation(db, id), waiting);
    const resumed = await appendSimulationEvents(db, id, [exampleEvents[3]]);
    assert.equal(resumed.outcomes[deferred.id].status, "applied");
    assert.equal(resumed.journal.filter((row) => row.kind === "charge_settlement").length, 1);
    assert.deepEqual(await readSimulation(db, id), resumed);
  } finally {
    await db.end();
  }
});

test("an actual Pass B hold can seed a simulation without mutating scheduling even after a late capture", async () => {
  const db = await connectLocalLedger();
  const owner = randomUUID();
  const customer = randomUUID();
  const bookingId = randomUUID();
  const slug = `simulation-fixture-${owner.slice(0, 8)}`;
  async function as(user) {
    await db.query("reset role");
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user })]);
    await db.query("set local role authenticated");
  }
  try {
    await db.query("begin");
    await db.query(`insert into auth.users (id, aud, role, email, email_confirmed_at)
      select id,'authenticated','authenticated',id::text || '@finance-fixture.example.test',now()
      from unnest($1::uuid[]) ids(id)`, [[owner, customer]]);
    const { rows: [business] } = await db.query(`insert into public.businesses
      (owner_id, slug, name, professional_name, city, region, timezone, visibility, status)
      values ($1,$2,'Finance Fixture','Test Stylist','Des Moines','IA','UTC','public','published') returning id`, [owner, slug]);
    const { rows: [service] } = await db.query(`insert into public.services
      (business_id,name,duration_minutes,labor_cents,materials_cents) values ($1,'Braids',60,20000,0) returning id`, [business.id]);
    await db.query(`insert into public.availability_rules (business_id, weekday, opens, closes)
      select $1, weekday, 0,1440 from generate_series(0,6) weekday`, [business.id]);
    const { rows: [time] } = await db.query(`select
      ((now() at time zone 'UTC')::date + 2 + time '10:00') at time zone 'UTC' as starts`);
    await as(customer);
    await db.query("select public.booking_request_create($1,$2,$3,$4,'',false)",
      [bookingId, slug, service.id, time.starts]);
    await as(owner);
    await db.query("select public.booking_quote_offer($1,$2,$3,60,20000,0,false)", [bookingId, randomUUID(), time.starts]);
    await db.query("reset role");
    const quote = await loadHeldBookingQuote(db, bookingId);
    const before = new Date(Date.parse(quote.holdExpiresAt) - 60000).toISOString();
    const late = quote.holdExpiresAt;
    const outcome = replayPaymentSimulation([
      { id: "real-snapshot", type: "booking.opened", at: before, quote },
      { id: "intent", type: "payment.intent", at: before, bookingId, intentId: "foreign-hold-deposit", phase: "deposit" },
      { id: "capture", type: "payment.captured", at: late, intentId: "foreign-hold-deposit", chargeId: "late",
        amountCents: 5299, serviceProcessingCents: 175, protectionProcessingCents: 9 },
    ]);
    assert.equal(outcome.bookings[0].status, "expired");
    assert.equal(outcome.charges[0].refundDue.serviceCents, 5000);
    const { rows: [actual] } = await db.query(`select r.status as request_status, reserv.status as reservation_status,
      b.id as accepted_booking from public.booking_requests r
      join public.booking_reservations reserv on reserv.request_id=r.id
      left join public.bookings b on b.id=r.id where r.id=$1`, [bookingId]);
    assert.deepEqual(actual, { request_status: "awaiting_confirmation", reservation_status: "held", accepted_booking: null });
  } finally {
    await db.query("rollback");
    await db.end();
  }
});
