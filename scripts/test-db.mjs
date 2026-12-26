import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { Client } from "pg";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const connectionString = process.env.PASS_A_TEST_DB_URL;
if (!connectionString || !["127.0.0.1", "localhost", "[::1]"].includes(new URL(connectionString).hostname)) {
  throw new Error("Set PASS_A_TEST_DB_URL to the local Supabase database from stack status.");
}

const owner = "9a000000-0000-4000-8000-000000000001";
const otherOwner = "9a000000-0000-4000-8000-000000000002";
const suspendedOwner = "9a000000-0000-4000-8000-000000000005";
const customer = "1a000000-0000-4000-8000-000000000001";
const otherCustomer = "1a000000-0000-4000-8000-000000000002";
const business = "9b000000-0000-4000-8000-000000000001";
const otherBusiness = "9b000000-0000-4000-8000-000000000002";

function dbTest(name, run) {
  test(name, async () => {
    const db = new Client({ connectionString, connectionTimeoutMillis: 5000 });
    await db.connect();
    try {
      await db.query("begin");
      await run(db);
    } finally {
      await db.query("rollback");
      await db.end();
    }
  });
}

async function as(db, userId, metadata = {}) {
  await db.query("reset role");
  await db.query("select set_config('request.jwt.claims', $1, true)", [
    JSON.stringify({ sub: userId ?? undefined, user_metadata: metadata }),
  ]);
  await db.query(userId ? "set local role authenticated" : "set local role anon");
}

async function rejects(db, command, params, code) {
  await db.query("savepoint before_denied_query");
  await assert.rejects(db.query(command, params), { code });
  await db.query("rollback to savepoint before_denied_query");
  await db.query("release savepoint before_denied_query");
}

async function createCustomers(db) {
  await db.query(
    "insert into auth.users (id, aud, role, email) values ($1,'authenticated','authenticated','db-one@example.test'), ($2,'authenticated','authenticated','db-two@example.test')",
    [customer, otherCustomer],
  );
}

const createBusiness = `insert into public.businesses (slug, name, professional_name, city, region, timezone, visibility)
  values ($1, $2, 'Ola Rivera', 'Las Vegas', 'NV', $3, 'public') returning id, owner_id, status`;
const addService = `insert into public.services (business_id, name, duration_minutes, labor_cents, materials_cents)
  values ($1, 'Test twists', $2, $3, $4) returning id, active, booking_mode`;

dbTest("published public and opted-in profiles expose only safe fields and active services", async (db) => {
  await as(db);
  const { rows: profiles } = await db.query("select * from public.public_profile($1)", ["desert-braid-studio"]);
  assert.equal(profiles.length, 1);
  assert.deepEqual(Object.keys(profiles[0]).sort(), ["bio", "city", "is_demo", "name", "professional_name", "region", "slug"]);
  assert.equal(profiles[0].is_demo, true);
  const { rows: services } = await db.query("select * from public.public_profile_services($1)", ["desert-braid-studio"]);
  assert.deepEqual(services.map(({ name }) => name).sort(), ["Medium knotless braids", "Two-strand twists"]);
  assert.equal(services.some((row) => "business_id" in row || "active" in row), false);
  assert.equal((await db.query("select * from public.public_profile('desert-braid-studio-henderson')")).rowCount, 1);
});

dbTest("draft, suspended and invite-only data are absent from all public RPCs", async (db) => {
  await as(db);
  for (const [slug, name] of [
    ["private-texture-room", "Private Texture Room"],
    ["quiet-comb-studio", "Quiet Comb Studio"],
    ["linen-mirror-studio", "Linen Mirror Studio"],
  ]) {
    for (const [rpc, value] of [["public_profile", slug], ["public_profile_services", slug], ["exact_name_lookup", name]]) {
      assert.equal((await db.query(`select * from public.${rpc}($1)`, [value])).rowCount, 0);
    }
  }
});

dbTest("exact name matches business or professional with case and outer-space tolerance", async (db) => {
  await as(db);
  const find = (name) => db.query("select * from public.exact_name_lookup($1)", [name]);
  assert.deepEqual((await find("  desert BRAID studio  ")).rows.map(({ city }) => city), ["Henderson", "Las Vegas"]);
  assert.equal((await find("MARA VALE")).rowCount, 1);
  for (const name of ["Mara", "Desert Braid", "%", "_", "Mara Vale,or()", ""]) {
    assert.equal((await find(name)).rowCount, 0, name);
  }
});

dbTest("anonymous role cannot read base tables or execute the private address command", async (db) => {
  await as(db);
  for (const table of ["businesses", "business_private_details", "services"]) {
    await rejects(db, `select * from public.${table}`, [], "42501");
  }
  await rejects(db, "select public.set_business_address($1, 'Private')", [business], "42501");
  assert.equal((await db.query("select to_regnamespace('admin') is null as absent")).rows[0].absent, true);
});

dbTest("an owner may set and replace private details, other identities cannot see or write them", async (db) => {
  await createCustomers(db);
  await as(db, owner);
  await db.query("select public.set_business_address($1, 'Test address')", [business]);
  await db.query("select public.set_business_address($1, 'Updated test address')", [business]);
  assert.equal((await db.query("select exact_address from public.business_private_details")).rows[0].exact_address, "Updated test address");

  for (const id of [otherOwner, customer, otherCustomer]) {
    await as(db, id, { role: "admin" });
    assert.equal((await db.query("select * from public.business_private_details where business_id = $1", [business])).rowCount, 0);
    assert.equal((await db.query("select * from public.businesses where id = $1", [business])).rowCount, 0);
    await rejects(db, "select public.set_business_address($1, 'Disallowed')", [business], "42501");
  }
});

dbTest("a customer can become an owner with the same identity and a draft", async (db) => {
  await createCustomers(db);
  await as(db, customer);
  assert.equal((await db.query("select * from public.businesses")).rowCount, 0);
  const { rows: [draft] } = await db.query(createBusiness, ["ola-studio", "Ola's Studio", "America/Los_Angeles"]);
  assert.equal(draft.owner_id, customer);
  assert.equal(draft.status, "draft");

  await rejects(db, "update public.businesses set owner_id = $1 where id = $2", [otherCustomer, draft.id], "42501");
  assert.equal((await db.query("update public.businesses set status = 'published' where id = $1", [draft.id])).rowCount, 1);
  await as(db, otherCustomer);
  assert.equal((await db.query("select * from public.businesses")).rowCount, 0);
  assert.equal((await db.query("select * from public.exact_name_lookup($1)", ["Ola's Studio"])).rowCount, 1);
  assert.equal((await db.query("select * from public.exact_name_lookup($1)", ["Ola Rivera"])).rowCount, 1);
});

dbTest("stylist setup details are valid and remain owner scoped in a draft", async (db) => {
  await createCustomers(db);
  await as(db, customer);
  const { rows: [draft] } = await db.query(createBusiness, ["stylist-draft", "Stylist draft", "UTC"]);
  await db.query("update public.businesses set work_location_type = 'mobile', specialty = 'braiding' where id = $1", [draft.id]);
  await rejects(db, "update public.businesses set work_location_type = 'unknown' where id = $1", [draft.id], "23514");
  assert.deepEqual((await db.query(
    "select work_location_type, specialty, status from public.businesses where id = $1", [draft.id],
  )).rows, [{ work_location_type: "mobile", specialty: "braiding", status: "draft" }]);

  await as(db, otherCustomer);
  assert.equal((await db.query("select specialty from public.businesses where id = $1", [draft.id])).rowCount, 0);
  assert.equal((await db.query("update public.businesses set specialty = 'other' where id = $1", [draft.id])).rowCount, 0);
  assert.equal((await db.query("select * from public.public_profile('stylist-draft')")).rowCount, 0);
  await as(db, null);
  await rejects(db, "select specialty from public.businesses where id = $1", [draft.id], "42501");
});

dbTest("commercial salon addresses appear only for published public salons that opt in", async (db) => {
  await createCustomers(db);
  await as(db, customer);
  const { rows: [draft] } = await db.query(createBusiness, ["salon-visibility", "Salon visibility", "UTC"]);
  const lookup = "select public.public_salon_location('salon-visibility') as address";
  await rejects(db, "update public.businesses set public_salon_address = 'Commercial salon'", [], "23514");
  await db.query("update public.businesses set work_location_type = 'salon', public_salon_address = 'Commercial salon'");
  await db.query("select public.set_business_address($1, 'Private appointment address')", [draft.id]);
  await as(db, null);
  assert.equal((await db.query(lookup)).rows[0].address, null);
  await as(db, customer);
  await db.query("update public.businesses set status = 'published'");
  await as(db, null);
  assert.equal((await db.query(lookup)).rows[0].address, "Commercial salon");
  await as(db, otherCustomer);
  assert.equal((await db.query("update public.businesses set public_salon_address = null")).rowCount, 0);
  await as(db, customer);
  await db.query("update public.businesses set public_salon_address = null");
  await as(db, null);
  assert.equal((await db.query(lookup)).rows[0].address, null);
});

dbTest("slug uniqueness, valid timezone and one business per owner are database constraints", async (db) => {
  await createCustomers(db);
  await as(db, customer);
  await rejects(db, createBusiness, ["desert-braid-studio", "Other studio", "UTC"], "23505");
  await rejects(db, createBusiness, ["invalid-timezone", "Other studio", "Planet/Fiction"], "23514");
  await rejects(db, createBusiness, ["Bad Slug", "Other studio", "UTC"], "23514");
  await db.query(createBusiness, ["first-studio", "First studio", "UTC"]);
  await rejects(db, createBusiness, ["second-studio", "Second studio", "UTC"], "23505");
});

dbTest("owner can create, read, update and delete services while competitors cannot", async (db) => {
  await as(db, owner);
  const { rows: [service] } = await db.query(addService, [business, 60, 8500, 0]);
  assert.equal(service.active, true);
  assert.equal(service.booking_mode, "request");
  assert.equal((await db.query("update public.services set booking_mode = 'instant', active = false where id = $1", [service.id])).rowCount, 1);
  assert.equal((await db.query("select active from public.services where id = $1", [service.id])).rows[0].active, false);
  await rejects(db, addService, [otherBusiness, 60, 8500, 0], "42501");

  await as(db, otherOwner);
  assert.equal((await db.query("select * from public.services where id = $1", [service.id])).rowCount, 0);
  assert.equal((await db.query("update public.services set name = 'Changed' where id = $1", [service.id])).rowCount, 0);
  assert.equal((await db.query("delete from public.services where id = $1", [service.id])).rowCount, 0);
  await rejects(db, addService, [business, 60, 8500, 0], "42501");
  assert.equal((await db.query("update public.businesses set name = 'Changed' where id = $1", [business])).rowCount, 0);

  await as(db, owner);
  assert.equal((await db.query("delete from public.services where id = $1", [service.id])).rowCount, 1);
});

dbTest("invalid price and duration fail at the database", async (db) => {
  await as(db, owner);
  for (const [duration, labor, materials] of [[0, 100, 100], [1441, 100, 100], [60, -1, 0], [60, 0, -1], [60, 10000000, 0]]) {
    await rejects(db, addService, [business, duration, labor, materials], "23514");
  }
  assert.equal((await db.query(addService, [business, 5, 0, 9999999])).rowCount, 1);
});

dbTest("only ordinary draft and publish transitions are available to owners", async (db) => {
  await as(db, owner);
  await rejects(db, "update public.businesses set status = 'suspended' where id = $1", [business], "42501");
  await rejects(db, "update public.businesses set is_demo = false where id = $1", [business], "42501");
  assert.equal((await db.query("update public.businesses set status = 'draft' where id = $1", [business])).rowCount, 1);
  assert.equal((await db.query("select * from public.public_profile('desert-braid-studio')")).rowCount, 0);
  assert.equal((await db.query("update public.businesses set status = 'published' where id = $1", [business])).rowCount, 1);
  assert.equal((await db.query("select * from public.public_profile('desert-braid-studio')")).rowCount, 1);

  await as(db, suspendedOwner);
  assert.equal((await db.query("select status from public.businesses")).rows[0].status, "suspended");
  assert.equal((await db.query("update public.businesses set status = 'published' where slug = 'linen-mirror-studio'")).rowCount, 0);
});
