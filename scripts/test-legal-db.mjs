import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import pg from "pg";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const connectionString = process.env.PASS_A_TEST_DB_URL;
const url = new URL(connectionString ?? "postgres://invalid");
if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) throw new Error("Use a local Phase 5 test database.");

const db = new pg.Client({ connectionString });
await db.connect();
const migration = new URL("../supabase/migrations/20261229160000_legal_center.sql", import.meta.url);
const owner = randomUUID();
const support = randomUUID();
const customer = randomUUID();
const second = randomUUID();
const booking = randomUUID();
const slug = "customer-terms";
const suffix = randomUUID().slice(0, 8);

async function as(role, id = "") {
  await db.query("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claims','{}',true)", [id]);
  if (role === "anon" || role === "authenticated") await db.query(`set local role ${role}`);
}

async function staff(command, data = {}) {
  return (await db.query("select public.favored_legal_staff($1,$2) value", [command, data])).rows[0].value;
}

async function rejectQuery(run, code) {
  await db.query("savepoint legal_rejection");
  try {
    await assert.rejects(run, { code });
  } finally {
    await db.query("rollback to legal_rejection");
    await db.query("release legal_rejection");
  }
}

async function publicVersions(scope) {
  return (await db.query("select public.favored_legal_public($1) value", [scope])).rows[0].value;
}

function draft(version, body = "Fixture agreement body for local regression. ".repeat(18)) {
  return { slug, version: `${suffix}.${version}`, title: "Fixture customer terms", summary: "Local regression agreement.", body };
}

try {
  await db.query("begin");
  const { rows: [installed] } = await db.query("select to_regnamespace('favored_legal') is not null as present");
  if (!installed.present) await db.query(readFileSync(migration, "utf8"));
  if ((await publicVersions(null)).length) throw new Error("Run against a local database without effective legal versions.");
  for (const account of [owner, support, customer, second]) {
    await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())", [account, `${account}@example.test`]);
  }
  await db.query("insert into trust_ops.staff(user_id,role) values ($1,'legal_owner'),($2,'support')", [owner, support]);

  await as("authenticated", owner);
  const { id: unapproved } = await staff("draft", draft("pending", "Pending owner approval. ".repeat(30)));
  const { id: first } = await staff("draft", draft("a"));
  const { id: future } = await staff("draft", draft("b"));
  await rejectQuery(() => staff("schedule", { id: first, effective: "2098-01-01T00:00:00Z" }), "22023");
  await rejectQuery(() => staff("approve", { id: unapproved, confirm: "yes" }), "22023");
  await rejectQuery(() => staff("approve", { id: first }), "22023");
  await staff("approve", { id: first, confirm: "yes" });
  await staff("approve", { id: future, confirm: "yes" });
  const pass2 = (await db.query("select exists(select from pg_tables where schemaname='favored_legal' and tablename='operating_entities') as installed")).rows[0].installed;
  if (pass2) await db.query("select public.favored_v1_governance('entity',$1)", [{
    registered_name: "Synthetic company", legal_form: "Synthetic LLC", jurisdiction: "Iowa",
    business_address: "1 Fixture Way", registration: "Test registration", legal_email: "legal@example.test",
    privacy_email: "privacy@example.test", support_email: "support@example.test", payment_account_reference: "acct_Example",
    effective: "2097-12-28T00:00:00Z",
  }]);
  await staff("schedule", { id: future, effective: "2098-01-01T00:00:00Z", material: true });

  await as("anon");
  assert.deepEqual(await publicVersions(null), []);
  await rejectQuery(() => staff("overview"), "42501");

  await as("authenticated", support);
  await rejectQuery(() => staff("approve", { id: first, confirm: "yes" }), "42501");
  await rejectQuery(() => staff("lookup", { account: customer }), "42501");
  const privacy = await staff("case-open", { kind: "privacy", subject: customer, reason: "Test privacy request" });
  assert.equal((await staff("overview")).cases[0].id, privacy.id);
  await staff("case-resolve", { id: privacy.id, outcome: "Closed after identity review." });
  await rejectQuery(() => staff("case-open", { kind: "enforcement", subject: customer, reason: "Test restriction" }), "42501");

  // Move the clock only for this rolled-back fixture, via the privileged test connection.
  await as("postgres");
  if (pass2) await db.query("alter table favored_legal.documents disable trigger favored_operating_entity_publication");
  await db.query("update favored_legal.documents set approved_at=now()-interval '2 days',effective_at=now()-interval '1 day' where id=$1", [first]);
  const signup = randomUUID();
  const addAccount = versions => db.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)", [
    signup, `${signup}@example.test`, { legal_versions: versions },
  ]);
  await rejectQuery(() => addAccount([]), "22023");
  await addAccount([first]);

  await as("authenticated", customer);
  assert.deepEqual((await publicVersions("individual")).map(value => value.id), [first]);
  const accept = versions => db.query("select public.favored_legal_accept('instant',$1,$2)", [booking, versions]);
  await rejectQuery(() => accept([]), "22023");
  await rejectQuery(() => accept([future]), "22023");
  await rejectQuery(() => db.query("select public.favored_legal_accept('individual',$1,$2)", [booking, [first]]), "42501");
  await accept([first]);
  await accept([first]);
  await rejectQuery(() => db.query("select * from favored_legal.acceptances"), "42501");

  await as("postgres");
  await db.query("update favored_legal.documents set approved_at=now()-interval '2 hours',effective_at=now()-interval '1 hour' where id=$1", [future]);
  assert.equal((await publicVersions(null)).filter(value => value.current).at(0).id, future);
  assert.equal((await publicVersions(null)).find(value => value.id === first).current, false);
  const requireReview = () => db.query("select favored_legal.require_acceptance($1,'instant',$2)", [customer, booking]);
  await rejectQuery(requireReview, "42501");

  await as("authenticated", customer);
  await rejectQuery(() => accept([first]), "22023");
  await accept([future]);
  await as("postgres");
  await requireReview();

  await as("authenticated", owner);
  const exported = await staff("export", { account: customer });
  assert.deepEqual(new Set(exported.map(entry => entry.document_id)), new Set([first, future]));
  assert.equal(exported.length, 2);
  assert.ok(exported.every(entry => entry.subject_id === booking && entry.context === "instant" && entry.body));
  assert.equal((await staff("lookup", { account: signup }))[0].context, "registration");
  assert.equal((await staff("lookup", { account: second })).length, 0);
  assert.ok((await staff("overview")).audit.some(entry => entry.action === "legal.export"));

  await as("postgres");
  const business = randomUUID();
  const group = randomUUID();
  const place = randomUUID();
  const unrelated = randomUUID();
  const guardian = randomUUID();
  await db.query(`insert into public.businesses(id,owner_id,slug,name,professional_name,city,region,timezone)
    values($1,$2,$3,'Test studio','Test stylist','Des Moines','IA','UTC')`, [business, second, `legal-${suffix}`]);
  const policy = terms => db.query(`insert into booking_engine.stylist_policy_versions(business_id,terms,published_by)
    values($1,$2,$3)`, [business, terms, second]);
  await rejectQuery(() => policy({ late_fee_cents: 2501, late_minutes: 15 }), "22023");
  await policy({ late_minutes: 15, cancellation_hours: 48 });
  await db.query(`insert into group_ops.events(id,business_id,organizer_id,title,occasion,timezone,proposed_start)
    values($1,$2,$3,'Test group','family','UTC',now()+interval '5 days')`, [group, business, customer]);
  await db.query(`insert into group_ops.guests(id,event_id,name,requested_service,position)
    values ($1,$2,'First guest','{}',1),($3,$2,'Second guest','{}',2)`, [place, group, unrelated]);
  await db.query(`insert into favored_legal.documents(id,slug,version,title,summary,body,approved_at,approved_by,effective_at)
    values($1,'group-guardian-terms',$2,'Test guardian terms','Local regression agreement.',$3,
      now()-interval '2 days',$4,now()-interval '1 day')`, [guardian, `qa-${suffix}`, draft("g").body, owner]);

  await as("authenticated", second);
  await rejectQuery(() => db.query("select public.favored_legal_accept('guardian',$1,$2,$3,'guardian')",
    [group, [guardian], place]), "42501");
  await as("authenticated", customer);
  await rejectQuery(() => db.query("select public.group_payment_attest($1,$2,'guardian')", [group, place]), "42501");
  await db.query("select public.favored_legal_accept('guardian',$1,$2,$3,'guardian')", [group, [guardian], place]);
  await rejectQuery(() => db.query("select public.group_payment_attest($1,$2,'organizer_managed')", [group, place]), "42501");
  await rejectQuery(() => db.query("select public.group_payment_attest($1,$2,'guardian')", [group, unrelated]), "42501");
  await db.query("select public.group_payment_attest($1,$2,'guardian')", [group, place]);
  await as("authenticated", owner);
  const authority = (await staff("export", { account: customer })).find(record => record.context === "guardian");
  assert.equal(authority.authority, "guardian");
  assert.equal(authority.place_id, place);

  console.log("Legal database regression passed (drafts, permissions, scheduling, case audit, registration, acceptance, reacceptance, archives, export, guardian scope and policy publication).");
} finally {
  await db.query("rollback");
  await db.end();
}
