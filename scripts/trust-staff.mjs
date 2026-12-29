import { existsSync } from "node:fs";
import { Client } from "pg";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const [operation, account, role, reason] = process.argv.slice(2);
if (!["grant","revoke"].includes(operation) || !/^[0-9a-f-]{36}$/i.test(account ?? "") ||
    !["support","finance","verification","analyst","legal_owner"].includes(role) || !reason?.trim() || reason.length > 500) {
  throw new Error("Usage: npm run trust:staff -- grant|revoke <confirmed-local-user-uuid> support|finance|verification|analyst|legal_owner '<reason>'");
}
const url = new URL(process.env.PASS_A_TEST_DB_URL);
if (url.protocol !== "postgresql:" || !["127.0.0.1","[::1]"].includes(url.hostname))
  throw new Error("Staff bootstrap requires the local administrative database.");
const db = new Client({ connectionString: url.href, connectionTimeoutMillis: 5000 });
await db.connect();
try {
  await db.query("begin");
  const confirmed = await db.query("select 1 from auth.users where id=$1 and email_confirmed_at is not null and not is_anonymous", [account]);
  if (operation === "grant" && !confirmed.rowCount) throw new Error("Choose an existing confirmed local account.");
  const change = await db.query(operation === "grant"
    ? "insert into trust_ops.staff values($1,$2) on conflict do nothing"
    : "delete from trust_ops.staff where user_id=$1 and role=$2", [account,role]);
  if (change.rowCount) await db.query("insert into trust_ops.audit(action,subject,reason) values($1,$2,$3)",
    [`local_staff_${operation}_${role}`,account,reason.trim()]);
  await db.query("commit");
  console.log(change.rowCount ? "Updated local staff access." : "Local staff access was already in that state.");
} finally {
  await db.end();
}
