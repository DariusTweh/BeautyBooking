import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const source = new URL(process.env.PASS_A_TEST_DB_URL ?? "postgres://invalid");
if (!["postgresql:", "postgres:"].includes(source.protocol)
    || !["127.0.0.1", "localhost", "[::1]"].includes(source.hostname)
    || source.search || source.hash) {
  throw new Error("Isolated Stripe tests require a loopback PASS_A_TEST_DB_URL without connection overrides.");
}

const name = "favored_stripe_test_" + randomBytes(8).toString("hex");
const target = new URL(source);
target.pathname = "/" + name;
const recovery = new URL(source);
const recoveryName = "favored_restore_test_" + randomBytes(8).toString("hex");
recovery.pathname = "/" + recoveryName;
const admin = new pg.Client({ connectionString: source.href });
const scratch = mkdtempSync(join(tmpdir(), "favored-stripe-test-"));
const archive = join(scratch, "schema.dump");
const entries = join(scratch, "schema.list");
const schemas = [
  "auth", "storage", "public", "booking_engine", "booking_internal", "finance_sim",
  "group_ops", "group_pay", "platform_ops", "stripe_sandbox", "trust_ops", "favored_legal",
];
let created = false;
let recoveryCreated = false;

function postgresCommand(program, args, connection) {
  // Leave connection credentials out of subprocess arguments and diagnostics.
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("PG"))),
    PGHOST: connection.hostname.replace(/^\[|\]$/g, ""),
    PGPORT: connection.port || "5432", PGDATABASE: decodeURIComponent(connection.pathname.slice(1)),
    PGUSER: decodeURIComponent(connection.username), PGPASSWORD: decodeURIComponent(connection.password) };
  return execFileSync(program, args, { env, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
}

function restoreSchema(connection, section = []) {
  postgresCommand("pg_restore", [
    "--no-owner", "--no-comments", "--exit-on-error", ...section, "-L", entries,
    "--dbname", decodeURIComponent(connection.pathname.slice(1)), archive,
  ], connection);
}

function runFixture(script, overrides = {}) {
  const result = spawnSync(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", script], {
    env: { ...process.env, PASS_A_TEST_DB_URL: target.href, PAYMENT_SIMULATION_DB_URL: target.href, ...overrides },
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`The isolated fixture failed with status ${result.status ?? result.signal}.`);
}

async function recoverySummary(connection) {
  const db = new pg.Client({ connectionString: connection.href });
  await db.connect();
  try {
    return (await db.query(`select
      (select count(*)::int from auth.users where email like '%@example.test') accounts,
      (select count(*)::int from favored_legal.documents where version like 'qa-%') synthetic_agreements,
      (select count(*)::int from favored_legal.holds) holds,
      (select count(*)::int from favored_legal.deletion_requests) privacy_requests,
      (select count(*)::int from booking_engine.v1_guardian_intakes) guardian_requests,
      (select count(*)::int from trust_ops.attachments) attachments,
      (select count(*)::int from stripe_sandbox.v1_refund_obligations) refund_obligations,
      (select count(*)::int from stripe_sandbox.jobs) worker_jobs,
      (select count(*)::int from platform_ops.notification_outbox) outbox_jobs,
      (select coalesce(sum(cents),0)::int from group_pay.refund_jobs) group_refund_cents,
      has_function_privilege('authenticated','public.favored_v1_guardian_intake(uuid)','execute') guardian_grant,
      has_table_privilege('authenticated','booking_engine.v1_guardian_intakes','select') guardian_table_grant,
      has_function_privilege('beauty_notification_worker','platform_ops.escalate_v1_disputes(integer)','execute') escalation_grant
    `)).rows[0];
  } finally {
    await db.end();
  }
}

try {
  await admin.connect();
  await admin.query(`create database "${name}"`);
  created = true;
  postgresCommand("pg_dump", ["-Fc", "--schema-only", "-f", archive], source);
  const list = postgresCommand("pg_restore", ["--list", archive], target);
  const filtered = list.split("\n").filter(line => {
    if (!/\bACL\b/.test(line)) return true;
    if (/\b(pg_[a-z_]+|supabase_admin|supabase_auth_admin|supabase_storage_admin)\b/.test(line)
        && /FUNCTION|DEFAULT ACL/.test(line)) return false;
    return line.includes("ACL - SCHEMA ") || schemas.some(schema => line.includes(`ACL ${schema} `));
  });
  writeFileSync(entries, filtered.join("\n"));
  restoreSchema(target);
  const fixture = new pg.Client({ connectionString: target.href });
  await fixture.connect();
  try {
    await fixture.query(readFileSync(new URL("../supabase/seed.sql", import.meta.url), "utf8"));
    await fixture.query(`
      insert into stripe_sandbox.launch_policy(commission_cutoff) values(now());
      insert into platform_ops.reward_reserve_policies values(1,100,500);
      insert into favored_legal.retention_categories values('reference_photos',90);
    `);
  } finally {
    await fixture.end();
  }
  if (process.argv.includes("--rehearse-recovery")) {
    runFixture("scripts/test-favored-pass2-db.mjs", { FAVORED_SAVE_SYNTHETIC_RESTORE_FIXTURE: "true" });
    const data = join(scratch, "data.dump");
    postgresCommand("pg_dump", ["-Fc", "--data-only", "-f", data, ...schemas.flatMap(schema => ["-n", schema])], target);
    await admin.query(`create database "${recoveryName}"`);
    recoveryCreated = true;
    restoreSchema(recovery, ["--section=pre-data"]);
    postgresCommand("pg_restore", ["--data-only", "--exit-on-error",
      "--dbname", recoveryName, data], recovery);
    restoreSchema(recovery, ["--section=post-data"]);
    const expected = await recoverySummary(target);
    assert.deepEqual(await recoverySummary(recovery), expected);
    assert.ok(expected.accounts >= 5 && expected.synthetic_agreements > 0 && expected.holds > 0);
    assert.ok(expected.privacy_requests > 0 && expected.guardian_requests > 0 && expected.attachments > 0);
    assert.ok(expected.refund_obligations > 0 && expected.worker_jobs > 0 && expected.outbox_jobs > 0);
    assert.ok(expected.group_refund_cents > 0 && expected.guardian_grant && expected.escalation_grant);
    assert.equal(expected.guardian_table_grant, false);
    console.log("Loopback synthetic schema and data recovery verified.", JSON.stringify(expected));
  } else {
    runFixture("scripts/test-stripe-sandbox-db.mjs");
    runFixture("scripts/test-favored-pass2-db.mjs");
  }
} finally {
  try {
    if (recoveryCreated) await admin.query(`drop database "${recoveryName}"`);
    if (created) await admin.query(`drop database "${name}"`);
  } finally {
    await admin.end();
    rmSync(scratch, { recursive: true, force: true });
  }
}
