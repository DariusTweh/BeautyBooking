import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { assertSandboxPlatform, assertTestObject, sandboxConfig, stripeClient } from "../src/lib/stripe-sandbox/config.ts";

for (const file of [".env.local", ".local/stripe-worker.env"]) if (existsSync(file)) process.loadEnvFile(file);
const config = sandboxConfig();
if (!config) throw new Error("Stripe sandbox must be enabled.");
const stripe = stripeClient(config);
await assertSandboxPlatform(stripe, config);

const rows = [];
for (const guests of [2, 6, 12]) {
  const protection = guests <= 6 ? 1299 : 1999;
  for (const mode of ["organizer", "split"]) {
    const amounts = mode === "organizer" ? [guests * 5000 + protection] : [5000 + protection, ...Array(guests - 1).fill(5000)];
    const payments = [];
    for (let index = 0; index < amounts.length; index++) {
      const key = `e2-5-economics-v3-${guests}-${mode}-${index}`;
      const intent = await stripe.paymentIntents.create({
        amount: amounts[index], currency: "usd", payment_method: "pm_card_visa", confirm: true,
        automatic_payment_methods: { enabled: true, allow_redirects: "never" },
        metadata: { fixture: "e2_5_unit_economics", guests: String(guests), mode, index: String(index) },
      }, { idempotencyKey: key });
      assertTestObject(intent);
      if (intent.status !== "succeeded" || typeof intent.latest_charge !== "string") throw new Error(`Test charge did not succeed: ${key}`);
      let charge = await stripe.charges.retrieve(intent.latest_charge);
      assertTestObject(charge);
      for (let retry = 0; typeof charge.balance_transaction !== "string" && retry < 15; retry++) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        charge = await stripe.charges.retrieve(intent.latest_charge);
      }
      if (typeof charge.balance_transaction !== "string") throw new Error(`Missing balance transaction: ${key}`);
      const balance = await stripe.balanceTransactions.retrieve(charge.balance_transaction);
      if (balance.amount !== amounts[index] || balance.amount - balance.fee !== balance.net) throw new Error(`Fee mismatch: ${key}`);
      payments.push({ intent: intent.id, charge: charge.id, balanceTransaction: balance.id,
        grossCents: balance.amount, processorFeeCents: balance.fee, netCents: balance.net, feeDetails: balance.fee_details });
    }
    rows.push({ guests, mode, protectionCents: protection, totalGrossCents: payments.reduce((v, p) => v + p.grossCents, 0),
      processingCents: payments.reduce((v, p) => v + p.processorFeeCents, 0), payments });
  }
}
mkdirSync(".local", { recursive: true });
writeFileSync(".local/e2-5-unit-economics.json", JSON.stringify({ fixture: "sandbox test card", laborPerGuestCents: 15000,
  depositPerGuestCents: 5000, acquisitionCommissionCents: 0, rows }, null, 2));
console.log(JSON.stringify(rows.map(({ guests, mode, protectionCents, totalGrossCents, processingCents, payments }) =>
  ({ guests, mode, charges: payments.length, protectionCents, totalGrossCents, processingCents })), null, 2));
