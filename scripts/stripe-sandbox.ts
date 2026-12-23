import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { Client } from "pg";
import { assertSandboxPlatform, assertTestObject, sandboxConfig, stripeClient } from "../src/lib/stripe-sandbox/config.ts";
import { one, sandboxDb } from "../src/lib/stripe-sandbox/store.ts";
import { runSandboxTick } from "../src/lib/stripe-sandbox/worker.ts";

for (const file of [".env.local", ".local/stripe-worker.env"]) {
  if (existsSync(file)) process.loadEnvFile(file);
}

async function localAdmin<T>(action: (db: Client, url: URL) => Promise<T>) {
  const value = process.env.PASS_A_TEST_DB_URL;
  if (!value) throw new Error("Set the local PostgreSQL administration URL.");
  const url = new URL(value);
  if (url.protocol !== "postgresql:" || !["127.0.0.1","[::1]"].includes(url.hostname)) throw new Error("Local PostgreSQL is required.");
  const db = new Client({ connectionString: value, connectionTimeoutMillis: 5000 });
  await db.connect();
  try { return await action(db, url); } finally { await db.end(); }
}

const [command, business, account, standardAfter, instantDestination, instantAfter, feeBps] = process.argv.slice(2);
if (command === "init-db") {
  await localAdmin(async (db, url) => {
    if (existsSync(".local/stripe-worker.env")) throw new Error("A local worker login file already exists.");
    const password = randomBytes(32).toString("base64url");
    const { rows: [command] } = await db.query(
      "select format('alter role beauty_sandbox_worker login password %L', $1::text) as sql", [password],
    );
    await db.query(command.sql);
    url.username = "beauty_sandbox_worker";
    url.password = password;
    mkdirSync(".local", { recursive: true });
    writeFileSync(".local/stripe-worker.env", `STRIPE_SANDBOX_DATABASE_URL=${url.href}\n`, { mode: 0o600, flag: "wx" });
    console.log("Created the dedicated local worker login. Use the ignored .local/stripe-worker.env file.");
  });
} else {
  const config = sandboxConfig();
  if (!config) throw new Error("Stripe sandbox mode is disabled.");
  const stripe = stripeClient(config);
  if (command === "enroll") {
    if (!business || !account || !standardAfter || !/^[0-9a-f-]{36}$/i.test(business) || !/^acct_[A-Za-z0-9]+$/.test(account) ||
        !Number.isFinite(Date.parse(standardAfter)) || (instantDestination &&
          (!/^(ba|card)_[A-Za-z0-9]+$/.test(instantDestination) || !instantAfter || !Number.isFinite(Date.parse(instantAfter)) ||
           !feeBps || !/^\d{1,4}$/.test(feeBps)))) throw new Error("Usage: enroll business-uuid sandbox-acct standard-after-iso [destination instant-after-iso fee-bps]");
    await assertSandboxPlatform(stripe, config);
    const [connected, balance, settings] = await Promise.all([
      stripe.accounts.retrieve(account), stripe.balance.retrieve({}, { stripeAccount: account }),
      stripe.balanceSettings.retrieve({}, { stripeAccount: account }),
    ]);
    assertTestObject(balance);
    if (connected.id === config.platform || !connected.payouts_enabled || connected.country !== "US" ||
        connected.default_currency !== "usd" || connected.capabilities?.transfers !== "active" ||
        settings.payments?.payouts?.schedule?.interval !== "manual") {
      throw new Error("Select a USD connected sandbox account with active transfers, payouts and a manual schedule.");
    }
    if (instantDestination) {
      const destination = await stripe.accounts.retrieveExternalAccount(account, instantDestination);
      if (!destination.available_payout_methods?.includes("instant")) throw new Error("The selected sandbox destination is not instant eligible.");
    }
    await localAdmin(async (db) => {
      await db.query(`insert into stripe_sandbox.sellers (business_id,account_id,standard_after,instant_after,instant_destination,instant_cost_bps)
        values($1,$2,$3,$4,$5,$6)`, [business, account, standardAfter, instantAfter ?? null, instantDestination ?? null, feeBps ?? null]);
    });
    console.log("Enrolled the local business for Stripe sandbox payments.");
  } else if (command === "run") {
    console.log(await sandboxDb(config, (db) => runSandboxTick(db, stripe, config)));
  } else if (command === "inspect") {
    await sandboxDb(config, async (db) => {
      const totals = await one(db, "select count(*)::int entries,coalesce(sum(cents),0)::text trial_balance_cents from stripe_sandbox.journal");
      const { rows: outstanding } = await db.query(`select operation,status,count(*)::int count from stripe_sandbox.jobs
          where status<>'submitted' group by operation,status order by operation,status`);
      const inbox = await one(db, "select count(*)::int pending from stripe_sandbox.inbox where processed_at is null");
      const gaps = await one(db, `select
        (select count(*)::int from stripe_sandbox.charges c left join stripe_sandbox.cash x
          on x.account_id=$1 and x.transaction_id=c.balance_txn and x.source_id=c.id and x.gross=c.gross
          where x.transaction_id is null) as captures_missing_cash,
        (select count(*)::int from stripe_sandbox.transfers where amount>0 and not connected_available) as unsettled_transfers,
        (select count(*)::int from stripe_sandbox.payouts where status in ('reserved','pending','in_transit','review')) as open_payouts`,
      [config.platform]);
      console.log(JSON.stringify({ mode: "sandbox", totals, outstanding, inbox, gaps }, null, 2));
    });
  } else {
    throw new Error("Usage: stripe:sandbox init-db | enroll … | run | inspect");
  }
}
