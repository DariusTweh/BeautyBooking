import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { Client } from "pg";
import { assertSandboxPlatform, assertTestObject, sandboxConfig, stripeClient } from "../src/lib/stripe-sandbox/config.ts";
import { syncGroupEvent } from "../src/lib/stripe-sandbox/group-sync.ts";
import { one } from "../src/lib/stripe-sandbox/store.ts";

for (const file of [".env.local", ".local/stripe-worker.env"]) if (existsSync(file)) process.loadEnvFile(file);
const config = sandboxConfig();
if (!config || !process.env.PASS_A_TEST_DB_URL) throw new Error("Local sandbox configuration required.");
const stripe = stripeClient(config);
await assertSandboxPlatform(stripe, config);
const db = new Client({ connectionString: process.env.PASS_A_TEST_DB_URL });
await db.connect();
try {
  const transfer = await one(db, `select t.id,t.provider_id,t.cents,t.reversed_cents,s.account_id,
    (select coalesce(sum(a.cents),0)::integer from stripe_sandbox.group_payout_allocations a
      where a.transfer_id=t.id) as payout_cents
    from group_pay.transfers t join stripe_sandbox.sellers s on s.business_id=t.business_id
    join group_pay.charges c on c.id=t.charge_id join group_pay.checkouts ck on ck.id=c.checkout_id
    join group_ops.events e on e.id=ck.event_id
    where e.id=$1 and t.guest_id=$2 and ck.phase='deposit' and e.title=$3`,
  ["bd5a9c5e-ea57-4a63-80ca-a5e7a8f8007a", "06cd376d-75cd-451a-a11d-386ef94814e6", "E2.5 HISTORICAL SANDBOX FIXTURE"]);
  assert.ok(transfer?.provider_id?.startsWith("tr_") && transfer.cents === 4841);
  assert.equal(transfer.payout_cents, 0, "Never reverse a paid-out lot in this controlled fixture.");
  const provider = await stripe.transfers.retrieve(transfer.provider_id);
  assertTestObject(provider);
  assert.equal(provider.amount, transfer.cents);
  const balance = await stripe.balance.retrieve({}, { stripeAccount: transfer.account_id });
  assertTestObject(balance);
  const available = balance.available.filter(item => item.currency === "usd").reduce((sum, item) => sum + item.amount, 0);
  assert.ok(available >= 1000, "The connected sandbox balance must cover the reversal.");
  const reversal = await stripe.transfers.createReversal(provider.id, { amount: 1000,
    metadata: { fixture: "e2_5_operator_approved_test_reversal" } },
  { idempotencyKey: `e2-5-fixture-reversal-${transfer.id}` });
  // Reversal objects omit `livemode`; the retrieved parent transfer is test-only.
  assert.equal(reversal.amount, 1000);
  await syncGroupEvent(db, stripe, config, { id: reversal.id, kind: "transfer.reversed",
    object_id: provider.id, account_id: config.platform, attempts: 0 });
  await db.query(`insert into trust_ops.audit(actor_id,action,subject,reason)
    values(null,'sandbox_fixture_transfer_reversal',$1,$2)`,
  [transfer.id,`Controlled test-only $10.00 Stripe reversal ${reversal.id}; no production financial decision.`]);
  const reconciled = await one(db, "select reversed_cents from group_pay.transfers where id=$1", [transfer.id]);
  assert.equal(reconciled.reversed_cents, 1000);
  console.log({ providerTransfer: provider.id, reversal: reversal.id, amountCents: reversal.amount,
    localReversedCents: reconciled.reversed_cents });
} finally { await db.end(); }
