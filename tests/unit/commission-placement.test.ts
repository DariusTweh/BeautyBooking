import assert from "node:assert/strict";
import { test } from "node:test";
import { exampleEvents } from "../../scripts/payment-simulation-example.mjs";
import { replayPaymentSimulation } from "../../src/lib/payments/simulation.ts";

const pending = exampleEvents.slice(0, exampleEvents.findIndex((event) => event.id === "provider-early"));
const settled = [...pending, exampleEvents.find((event) => event.id === "balance-settles")!];

test("final-balance allocation releases only net settled deposits and reconciles once the balance settles", () => {
  const baseline = replayPaymentSimulation(pending);
  const alternative = replayPaymentSimulation(pending, "final_balance");
  assert.equal(baseline.sellers[0].availableCents, 1825);
  assert.equal(alternative.sellers[0].availableCents, 4825);
  assert.equal(alternative.sellers[0].earnedPendingSettlementCents, 15000);
  assert.equal(alternative.bookings[0].commissionCollectedCents, 0);
  assert.equal(alternative.reconciliation.netCents, 0);
  assert.equal(alternative.reconciliation.accountTotals.platform_pending, 14535);
  const later = replayPaymentSimulation(settled, "final_balance");
  assert.equal(later.sellers[0].availableCents, 16360);
  assert.equal(later.bookings[0].commissionCollectedCents, 3000);
  assert.equal(replayPaymentSimulation(settled).sellers[0].availableCents, 16360);
});

test("a failed final balance leaves the assessment uncollected with no advance or deposit clawback", () => {
  const events = [...pending.slice(0, -1), { id: "balance-failed", at: "2027-01-02T13:03:00Z",
    type: "payment.failed", intentId: "balance", reason: "Test decline" }];
  const alternative = replayPaymentSimulation(events, "final_balance");
  assert.equal(alternative.bookings[0].commissionAssessedCents, 3000);
  assert.equal(alternative.bookings[0].commissionCollectedCents, 0);
  assert.equal(alternative.sellers[0].availableCents, 4825);
  assert.equal(alternative.reconciliation.accountTotals.platform_pending, 0);
  assert.equal(alternative.bookings[0].outstandingServiceCents, 15000);
  assert.equal(replayPaymentSimulation(events).bookings[0].commissionCollectedCents, 3000);
});
