import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { Client } from "pg";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const connectionString = process.env.PASS_A_TEST_DB_URL;
if (!connectionString || !["127.0.0.1", "localhost", "[::1]"].includes(new URL(connectionString).hostname)) {
  throw new Error("Set PASS_A_TEST_DB_URL to the local Supabase database.");
}

async function connect() {
  const db = new Client({ connectionString, connectionTimeoutMillis: 5000 });
  await db.connect();
  return db;
}

async function as(db, id) {
  await db.query("reset role");
  await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(id ? { sub: id } : {})]);
  await db.query(id ? "set local role authenticated" : "set local role anon");
}

async function denied(db, query, values, code) {
  await db.query("savepoint before_denied");
  await assert.rejects(db.query(query, values), { code });
  await db.query("rollback to savepoint before_denied");
  await db.query("release savepoint before_denied");
}

async function fixture(db, { visibility = "public", timezone = "UTC", open = true } = {}) {
  const people = Array.from({ length: 4 }, () => randomUUID());
  await db.query(`insert into auth.users (id, aud, role, email, email_confirmed_at)
    select id, 'authenticated', 'authenticated', id::text || '@booking-db.example.test',
      case when position < 4 then now() else null end
    from unnest($1::uuid[]) with ordinality as identities(id, position)`, [people]);
  const [owner, customer, other, unverified] = people;
  const slug = `fixture-${owner.slice(0, 12)}`;
  const { rows: [business] } = await db.query(`insert into public.businesses
    (owner_id, slug, name, professional_name, city, region, timezone, visibility, status)
    values ($1,$2,'Fixture Studio','Test Stylist','Des Moines','IA',$3,$4,'published') returning id`,
    [owner, slug, timezone, visibility]);
  const { rows: [service] } = await db.query(`insert into public.services
    (business_id, name, duration_minutes, labor_cents, materials_cents, buffer_minutes)
    values ($1,'Braids',60,10000,1500,15) returning id`, [business.id]);
  if (open) await db.query(`insert into public.availability_rules (business_id, weekday, opens, closes)
    select $1, day, 0, 1440 from generate_series(0,6) as day`, [business.id]);
  const { rows: [dates] } = await db.query(`select
    ((now() at time zone 'UTC')::date + 2)::text as day,
    ((now() at time zone 'UTC')::date + 2 + time '10:00') at time zone 'UTC' as starts,
    ((now() at time zone 'UTC')::date + 2 + time '11:15') at time zone 'UTC' as adjacent,
    ((now() at time zone 'UTC')::date + 2 + time '10:30') at time zone 'UTC' as overlap`);
  return { people, owner, customer, other, unverified, slug, business: business.id, service: service.id, ...dates };
}

function dbTest(name, run) {
  test(name, async () => {
    const db = await connect();
    try {
      await db.query("begin");
      await run(db);
    } finally {
      await db.query("rollback");
      await db.end();
    }
  });
}

const requestSql = "select public.booking_request_create($1,$2,$3,$4,$5,$6) as id";
const offerSql = "select public.booking_quote_offer($1,$2,$3,$4,$5,$6,$7) as id";
const acceptSql = "select public.booking_quote_accept($1,$2) as id";
const transitionSql = "select public.booking_transition($1,$2,$3,$4) as status";
const inviteSql = "select public.booking_invite_redeem($1) as slug";
const slotSql = "select starts_at from public.booking_slots($1,$2,$3,$4)";
const first = async (db, sql, params = []) => (await db.query(sql, params)).rows[0];
const requestArgs = (f, { id = randomUUID(), starts = f.starts, privateLink = false } = {}) =>
  [id, f.slug, f.service, starts, "Private test intake", privateLink];
const offerArgs = (id, starts, { key = randomUUID(), duration = 60, labor = 12000, materials = 1500, share = false } = {}) =>
  [id, key, starts, duration, labor, materials, share];

async function book(db, f, { share = false } = {}) {
  await as(db, f.customer);
  const { id } = await first(db, requestSql, requestArgs(f));
  await as(db, f.owner);
  const { id: quote } = await first(db, offerSql, offerArgs(id, f.starts, { share }));
  await as(db, f.customer);
  assert.equal((await first(db, acceptSql, [id, quote])).id, id);
  return { id, quote };
}

dbTest("anonymous public availability reveals times only and requires a verified customer for requests", async (db) => {
  const f = await fixture(db);
  await as(db, null);
  const { rows } = await db.query(slotSql, [f.slug, f.service, f.day, false]);
  assert.ok(rows.some(({ starts_at }) => starts_at.getTime() === f.starts.getTime()));
  assert.deepEqual(Object.keys(rows[0]), ["starts_at"]);
  for (const table of ["booking_requests", "booking_quotes", "bookings", "booking_reservations", "booking_addresses", "booking_events"]) {
    await denied(db, `select * from public.${table}`, [], "42501");
  }
  await denied(db, requestSql, requestArgs(f), "42501");
  await as(db, f.unverified);
  await denied(db, requestSql, requestArgs(f), "42501");
  await as(db, f.owner);
  await denied(db, requestSql, requestArgs(f), "42501");
});

dbTest("only the stylist can check example slots for an active service in a draft", async (db) => {
  const f = await fixture(db);
  await db.query("update public.businesses set status = 'draft' where id = $1", [f.business]);
  const exampleSlots = "select starts_at from public.stylist_example_slots($1, $2)";
  await as(db, null);
  await denied(db, exampleSlots, [f.service, f.day], "42501");
  await as(db, f.customer);
  assert.equal((await db.query(exampleSlots, [f.service, f.day])).rowCount, 0);
  await as(db, f.owner);
  assert.equal((await db.query(exampleSlots, [f.service, f.day])).rowCount, 8);
  assert.equal((await db.query(slotSql, [f.slug, f.service, f.day, false])).rowCount, 0);
});

dbTest("mobile quotes cannot attach a studio address and can retain a confirmed address on a reschedule", async (db) => {
  const f = await fixture(db);
  await db.query("update public.businesses set work_location_type = 'at_home' where id = $1", [f.business]);
  await as(db, f.owner);
  await db.query("select public.set_business_address($1, 'Private studio location')", [f.business]);
  const confirmed = await book(db, f, { share: true });
  await as(db, f.owner);
  await db.query("update public.businesses set work_location_type = 'mobile' where id = $1", [f.business]);
  const alternate = await first(db, offerSql, offerArgs(confirmed.id, f.adjacent));
  assert.ok(alternate.id);

  await as(db, f.other);
  const request = await first(db, requestSql, requestArgs(f, { starts: new Date(+f.adjacent + 90 * 60000) }));
  await as(db, f.owner);
  const args = offerArgs(request.id, new Date(+f.adjacent + 90 * 60000), { share: true });
  await denied(db, offerSql, args, "22023");
  assert.ok((await first(db, offerSql, [...args.slice(0, -1), false])).id);
});

dbTest("owner-only hours and exceptions override weekly hours across midnight and enforce buffers", async (db) => {
  const f = await fixture(db, { open: false });
  const weekday = f.starts.getUTCDay();
  const schedule = "select public.booking_schedule_change($1,$2,$3,$4,$5,$6,$7,$8)";
  const addOvernight = ["weekly", weekday, f.day, 1320, 1560, randomUUID(), 15, ""];
  await as(db, f.customer);
  await denied(db, schedule, addOvernight, "42501");

  await as(db, f.owner);
  await db.query(schedule, addOvernight);
  await db.query(schedule, addOvernight);
  assert.equal((await db.query("select * from public.availability_rules")).rowCount, 1);
  const nextDay = new Date(f.starts.getTime() + 86400000).toISOString().slice(0, 10);
  await as(db, null);
  const { rows } = await db.query(slotSql, [f.slug, f.service, nextDay, false]);
  assert.deepEqual(rows.map((slot) => slot.starts_at.toISOString().slice(11, 16)), ["00:00", "00:15", "00:30", "00:45"]);
  await as(db, f.owner);
  await db.query(schedule, ["closed", 0, nextDay, 0, 0, randomUUID(), 15, ""]);
  await as(db, null);
  assert.equal((await db.query(slotSql, [f.slug, f.service, nextDay, false])).rowCount, 0);
  await as(db, f.owner);
  await db.query(schedule, ["override", 0, nextDay, 540, 660, randomUUID(), 15, ""]);
  await as(db, null);
  const overridden = await db.query(slotSql, [f.slug, f.service, nextDay, false]);
  assert.deepEqual(overridden.rows.map((slot) => slot.starts_at.toISOString().slice(11, 16)), ["09:00", "09:15", "09:30", "09:45"]);
});

dbTest("DST projection skips nonexistent spring minutes and keeps both repeated fall instants", async (db) => {
  const f = await fixture(db, { timezone: "America/Chicago", open: false });
  await db.query("insert into public.availability_rules (business_id, weekday, opens, closes) values ($1,0,60,240)", [f.business]);
  const openAt = `select booking_engine.open_ranges($1, 'America/Chicago', $2, $3) @> $4::timestamptz as open`;
  const spring = ["2026-03-08T06:00:00Z", "2026-03-08T11:00:00Z"];
  const fall = ["2026-11-01T05:00:00Z", "2026-11-01T11:00:00Z"];
  const minutes = await first(db, `select sum(extract(epoch from upper(span)-lower(span))) / 60 as count
    from unnest(booking_engine.open_ranges($1,'America/Chicago',$2,$3)) span`, [f.business, ...spring]);
  assert.equal(Number(minutes.count), 120);
  assert.equal((await first(db, openAt, [f.business, ...spring, "2026-03-08T08:30:00Z"])).open, true);
  for (const repeated of ["2026-11-01T06:30:00Z", "2026-11-01T07:30:00Z"]) {
    assert.equal((await first(db, openAt, [f.business, ...fall, repeated])).open, true);
    const { wall } = await first(db, "select (\$1::timestamptz at time zone 'America/Chicago')::time::text as wall", [repeated]);
    assert.equal(wall, "01:30:00");
  }
});

dbTest("requests, offer and acceptance retry once and immutable quotes snapshot revised amounts and terms", async (db) => {
  const f = await fixture(db);
  await as(db, f.customer);
  const input = requestArgs(f);
  const { id } = await first(db, requestSql, input);
  assert.equal((await first(db, requestSql, input)).id, id);
  await denied(db, offerSql, offerArgs(id, f.starts), "42501");

  await as(db, f.owner);
  const firstInput = offerArgs(id, f.starts);
  const { id: firstQuote } = await first(db, offerSql, firstInput);
  assert.equal((await first(db, offerSql, firstInput)).id, firstQuote);
  await db.query("select public.booking_schedule_change('settings',0::smallint,current_date,0,0,$1,30,'New scheduling terms')", [randomUUID()]);
  await db.query("update public.services set labor_cents = 8000 where id = $1", [f.service]);
  const { id: secondQuote } = await first(db, offerSql, offerArgs(id, f.starts, { labor: 13000 }));
  await denied(db, "update public.booking_quotes set labor_cents = 1 where id = $1", [firstQuote], "42501");
  await denied(db, "delete from public.booking_events where request_id = $1", [id], "42501");
  await denied(db, acceptSql, [id, secondQuote], "42501");

  await as(db, f.customer);
  assert.equal((await first(db, acceptSql, [id, firstQuote])).id, null);
  assert.equal((await first(db, acceptSql, [id, secondQuote])).id, id);
  assert.equal((await first(db, acceptSql, [id, secondQuote])).id, id);
  const { rows: versions } = await db.query(
    "select version, total_cents, cancellation_terms from public.booking_quotes where request_id = $1 order by version", [id],
  );
  assert.equal(versions[0].total_cents, 13500);
  assert.match(versions[0].cancellation_terms, /Either participant/);
  assert.deepEqual(versions[1], { version: 2, total_cents: 14500, cancellation_terms: "New scheduling terms" });
  assert.equal((await db.query("select * from public.booking_events where request_id=$1 and kind='accepted'", [id])).rowCount, 1);
});

dbTest("address is hidden before confirmation, restricted to participants and closed after cancellation", async (db) => {
  const f = await fixture(db);
  await as(db, f.owner);
  await db.query("select public.set_business_address($1,'Original test address')", [f.business]);
  await as(db, f.customer);
  const { id } = await first(db, requestSql, requestArgs(f));
  await as(db, f.owner);
  const { id: quote } = await first(db, offerSql, offerArgs(id, f.starts, { share: true }));
  await db.query("select public.set_business_address($1,'Replacement test address')", [f.business]);
  await as(db, f.customer);
  assert.equal((await db.query("select * from public.booking_addresses where booking_id=$1", [id])).rowCount, 0);
  await first(db, acceptSql, [id, quote]);
  assert.equal((await first(db, "select exact_address from public.booking_addresses where booking_id=$1", [id])).exact_address,
    "Original test address");
  await as(db, f.other);
  for (const [table, field] of [["booking_requests", "id"], ["booking_quotes", "request_id"], ["bookings", "id"],
    ["booking_events", "request_id"], ["booking_addresses", "booking_id"]]) {
    assert.equal((await db.query(`select * from public.${table} where ${field}=$1`, [id])).rowCount, 0);
  }
  await denied(db, acceptSql, [id, quote], "42501");
  await denied(db, transitionSql, [id, "cancel", "", quote], "42501");
  await as(db, f.customer);
  assert.equal((await first(db, transitionSql, [id, "cancel", "Change of plans", quote])).status, "cancelled_customer");
  await first(db, transitionSql, [id, "cancel", "", quote]);
  assert.equal((await db.query("select * from public.booking_addresses where booking_id=$1", [id])).rowCount, 0);
  assert.equal((await db.query("select * from public.booking_events where request_id=$1 and kind='cancelled'", [id])).rowCount, 1);
  assert.ok((await db.query(slotSql, [f.slug, f.service, f.day, false])).rows.some(({ starts_at }) => +starts_at === +f.starts));
});

dbTest("availability edits preserve existing holds and a competing owner cannot manage the appointment", async (db) => {
  const f = await fixture(db);
  const competitor = await fixture(db);
  await as(db, f.customer);
  const { id } = await first(db, requestSql, requestArgs(f));
  await as(db, f.owner);
  const { id: quote } = await first(db, offerSql, offerArgs(id, f.starts));
  await db.query("select public.booking_schedule_change('closed',0::smallint,$1,0,0,$2,15,'')",
    [f.day, randomUUID()]);

  await as(db, competitor.owner);
  assert.equal((await db.query("select * from public.booking_requests where id=$1", [id])).rowCount, 0);
  await denied(db, "select * from public.booking_owner_slots($1,$2,60)", [id, f.day], "42501");
  await denied(db, offerSql, offerArgs(id, f.starts), "42501");

  await as(db, f.customer);
  assert.equal((await db.query(slotSql, [f.slug, f.service, f.day, false])).rowCount, 0);
  assert.equal((await first(db, acceptSql, [id, quote])).id, id);
  assert.equal((await first(db, "select status from public.booking_requests where id=$1", [id])).status, "confirmed");
});

dbTest("expiring a hold persists an event and immediately frees the range for a new request", async (db) => {
  const f = await fixture(db);
  await as(db, f.customer);
  const { id } = await first(db, requestSql, requestArgs(f));
  await as(db, f.owner);
  const { id: quote } = await first(db, offerSql, offerArgs(id, f.starts));
  await db.query("reset role");
  await db.query("update public.booking_quotes set expires_at = now() - interval '1 minute' where id=$1", [quote]);
  await db.query("update public.booking_reservations set expires_at = now() - interval '1 minute' where quote_id=$1", [quote]);
  await as(db, f.customer);
  assert.equal((await first(db, acceptSql, [id, quote])).id, null);
  assert.equal((await first(db, "select status from public.booking_requests where id=$1", [id])).status, "expired");
  assert.equal((await db.query("select * from public.booking_events where request_id=$1 and kind='expired'", [id])).rowCount, 1);
  await as(db, f.other);
  assert.ok((await first(db, requestSql, requestArgs(f))).id);
});

dbTest("rescheduling retains the original until acceptance and snapshots unchanged policy and price", async (db) => {
  const f = await fixture(db);
  const booked = await book(db, f);
  await as(db, f.owner);
  const { id: alternate } = await first(db, offerSql, offerArgs(booked.id, f.overlap, { duration: 15, labor: 1 }));
  assert.equal(+(await first(db, "select starts_at from public.bookings where id=$1", [booked.id])).starts_at, +f.starts);
  await as(db, f.other);
  const availability = (await db.query(slotSql, [f.slug, f.service, f.day, false])).rows;
  assert.equal(availability.some(({ starts_at }) => +starts_at === +f.starts || +starts_at === +f.overlap), false);
  await as(db, f.customer);
  assert.equal((await first(db, acceptSql, [booked.id, alternate])).id, booked.id);
  assert.equal((await first(db, acceptSql, [booked.id, alternate])).id, booked.id);
  assert.equal(+(await first(db, "select starts_at from public.bookings where id=$1", [booked.id])).starts_at, +f.overlap);
  const quotes = (await db.query("select labor_cents, duration_minutes, cancellation_terms from public.booking_quotes where request_id=$1", [booked.id])).rows;
  assert.deepEqual(quotes[0], quotes[1]);
  assert.equal((await db.query("select * from public.booking_events where request_id=$1 and kind='rescheduled'", [booked.id])).rowCount, 1);
});

dbTest("rejecting or expiring an alternate holds the original, and professional cancellation releases it", async (db) => {
  const f = await fixture(db);
  const booked = await book(db, f);
  await as(db, f.owner);
  let alternate = (await first(db, offerSql, offerArgs(booked.id, f.adjacent))).id;
  await as(db, f.customer);
  await first(db, transitionSql, [booked.id, "reject_alternate", "", alternate]);
  assert.equal((await first(db, acceptSql, [booked.id, alternate])).id, null);
  await as(db, f.owner);
  alternate = (await first(db, offerSql, offerArgs(booked.id, f.adjacent))).id;
  await db.query("reset role");
  await db.query("update public.booking_quotes set expires_at=now() - interval '1 second' where id=$1", [alternate]);
  await db.query("update public.booking_reservations set expires_at=now() - interval '1 second' where quote_id=$1", [alternate]);
  await as(db, f.customer);
  assert.equal((await first(db, acceptSql, [booked.id, alternate])).id, null);
  assert.equal(+(await first(db, "select starts_at from public.bookings where id=$1", [booked.id])).starts_at, +f.starts);
  assert.equal((await first(db, "select status, pending_quote_id from public.booking_requests where id=$1", [booked.id])).status, "confirmed");
  await as(db, f.owner);
  assert.equal((await first(db, transitionSql, [booked.id, "cancel", "Unavailable", alternate])).status, "cancelled_professional");
  await db.query("reset role");
  assert.equal((await db.query("select * from public.booking_reservations where request_id=$1 and status<>'released'", [booked.id])).rowCount, 0);
});

dbTest("invite tokens are private, single-recipient, expiring, revocable and allow one request per link", async (db) => {
  const f = await fixture(db, { visibility: "invite_only" });
  await as(db, f.owner);
  const make = "select public.booking_invite_create(48) as token";
  const { token } = await first(db, make);
  const { id: invite } = await first(db, "select id from public.booking_invites where business_id=$1", [f.business]);
  await denied(db, "select token_hash from public.booking_invites where id=$1", [invite], "42501");
  await as(db, f.customer);
  assert.equal((await db.query(slotSql, [f.slug, f.service, f.day, true])).rowCount, 0);
  assert.equal((await first(db, inviteSql, [token])).slug, f.slug);
  assert.equal((await first(db, inviteSql, [token])).slug, f.slug);
  assert.equal((await db.query("select * from public.public_profile($1)", [f.slug])).rowCount, 0);
  assert.equal((await db.query("select * from public.booking_menu($1,false)", [f.slug])).rowCount, 0);
  assert.ok((await db.query(slotSql, [f.slug, f.service, f.day, true])).rowCount);
  assert.ok((await first(db, requestSql, requestArgs(f, { privateLink: true }))).id);
  await denied(db, requestSql, requestArgs(f, { privateLink: true }), "42501");

  await as(db, f.other);
  await denied(db, inviteSql, [token], "42501");
  const revoke = "select public.booking_invite_revoke($1)";
  await denied(db, revoke, [invite], "42501");
  await as(db, f.owner);
  await db.query(revoke, [invite]);
  const { token: expiringToken } = await first(db, make);
  await db.query("reset role");
  await db.query("update public.booking_invites set expires_at=now() - interval '1 minute' where business_id=$1 and revoked_at is null", [f.business]);
  await as(db, f.other);
  await denied(db, inviteSql, [expiringToken], "42501");
  await as(db, f.customer);
  await denied(db, inviteSql, [token], "42501");
  assert.equal((await db.query(slotSql, [f.slug, f.service, f.day, true])).rowCount, 0);
});

dbTest("owners can decline, complete and mark no-show only in allowed states", async (db) => {
  const f = await fixture(db);
  const booked = await book(db, f);
  await as(db, f.customer);
  await denied(db, transitionSql, [booked.id, "complete", "", booked.quote], "42501");
  await as(db, f.owner);
  assert.equal((await first(db, transitionSql, [booked.id, "start", "", booked.quote])).status, "confirmed");
  assert.equal((await first(db, transitionSql, [booked.id, "no_show", "", booked.quote])).status, "confirmed");
  await db.query("reset role");
  await db.query("update public.bookings set starts_at=now() - interval '2 hours', ends_at=now()-interval '1 hour' where id=$1", [booked.id]);
  await as(db, f.owner);
  assert.equal((await first(db, transitionSql, [booked.id, "start", "", booked.quote])).status, "in_progress");
  assert.equal((await first(db, transitionSql, [booked.id, "complete", "", booked.quote])).status, "completed");
  const second = await book(db, { ...f, starts: f.adjacent });
  await db.query("reset role");
  await db.query("update public.bookings set starts_at=now() - interval '2 hours', ends_at=now()-interval '1 hour' where id=$1", [second.id]);
  await as(db, f.owner);
  assert.equal((await first(db, transitionSql, [second.id, "no_show", "", second.quote])).status, "no_show");
  await as(db, f.customer);
  const { id: requested } = await first(db, requestSql, requestArgs(f, { starts: new Date(+f.adjacent + 75 * 60000) }));
  await as(db, f.owner);
  assert.equal((await first(db, transitionSql, [requested, "decline", "Unavailable", booked.quote])).status, "declined");
});

test("parallel holds serialize, stale confirmation loses, and a half-open buffer boundary remains bookable", async () => {
  const root = await connect();
  const firstConnection = await connect();
  const secondConnection = await connect();
  let f;
  async function transact(db, user, sql, args) {
    await db.query("begin");
    try {
      await as(db, user);
      const row = await first(db, sql, args);
      await db.query("commit");
      return row;
    } catch (error) {
      await db.query("rollback");
      throw error;
    }
  }
  try {
    f = await fixture(root);
    const a = await transact(firstConnection, f.customer, requestSql, requestArgs(f));
    const b = await transact(secondConnection, f.other, requestSql, requestArgs(f));
    const attempts = await Promise.allSettled([
      transact(firstConnection, f.owner, offerSql, offerArgs(a.id, f.starts)),
      transact(secondConnection, f.owner, offerSql, offerArgs(b.id, f.starts)),
    ]);
    assert.equal(attempts.filter((entry) => entry.status === "fulfilled").length, 1);
    const loser = attempts.findIndex((entry) => entry.status === "rejected");
    assert.equal(attempts[loser].reason.code, "23P01");
    const winner = 1 - loser;
    const requests = [a.id, b.id];
    const customers = [f.customer, f.other];
    const staleQuote = attempts[winner].value.id;
    await root.query("update public.booking_quotes set expires_at=now() - interval '1 minute' where id=$1", [staleQuote]);
    await root.query("update public.booking_reservations set expires_at=now() - interval '1 minute' where quote_id=$1", [staleQuote]);
    const fresh = await transact(firstConnection, f.owner, offerSql, offerArgs(requests[loser], f.starts));
    const confirmed = await Promise.all([
      transact(firstConnection, customers[winner], acceptSql, [requests[winner], staleQuote]),
      transact(secondConnection, customers[loser], acceptSql, [requests[loser], fresh.id]),
    ]);
    assert.deepEqual(confirmed.map(({ id }) => id), [null, requests[loser]]);
    await assert.rejects(root.query("update public.booking_reservations set status='confirmed' where quote_id=$1", [staleQuote]),
      { code: "23P01" });
    const { rows } = await root.query("select status from public.booking_reservations where business_id=$1 and status='confirmed'", [f.business]);
    assert.equal(rows.length, 1);
    const available = await transact(firstConnection, f.customer, "select array_agg(starts_at) as starts from public.booking_slots($1,$2,$3,false)",
      [f.slug, f.service, f.day]);
    assert.ok(available.starts.some((starts) => +new Date(starts) === +f.adjacent));
    assert.equal(available.starts.some((starts) => +new Date(starts) === +f.overlap), false);
  } finally {
    if (f) await root.query("delete from auth.users where id = any($1::uuid[])", [f.people]);
    await Promise.all([root.end(), firstConnection.end(), secondConnection.end()]);
  }
});
