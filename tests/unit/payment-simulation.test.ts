import assert from "node:assert/strict";
import { test } from "node:test";
import { exampleEvents } from "../../scripts/payment-simulation-example.mjs";
import { percentageCents } from "../../src/lib/payments/model.ts";
import { replayPaymentSimulation } from "../../src/lib/payments/simulation.ts";

const bookingId = "demo-booking";
const businessId = "demo-studio";
const customerId = "demo-customer";
const at = (hour: string, minute = "00") => `2027-01-02T${hour}:${minute}:00Z`;
const start = exampleEvents.find((event) => event.id === "open")!;
const deposit = exampleEvents.find((event) => event.id === "deposit-capture")!;
const eligibility = exampleEvents.find((event) => event.id === "provider-later")!;

function through(id: string) {
  return exampleEvents.slice(0, exampleEvents.findIndex((event) => event.id === id) + 1);
}

function lastCapture(type: string, extra: Record<string, unknown> = {}, time = at("14","05")) {
  return { id: `fixture-${type}-${time}`, type, at: time, ...extra };
}

function refund(id: string, time: string, serviceCents: number, protectionCents: number) {
  return { id: `request-${id}`, at: time, type: "refund.requested", refundId: id, chargeId: "deposit-charge",
    serviceCents, protectionCents, reason: "Simulated approved refund" };
}

test("pricing and double-entry reconciliation remain exact through two charges and both payout methods", () => {
  const result = replayPaymentSimulation(exampleEvents);
  assert.equal(result.mode, "simulation");
  assert.equal(result.reconciliation.netCents, 0);
  assert.deepEqual(result, replayPaymentSimulation(structuredClone(exampleEvents)));
  assert.equal(result.bookings[0].quote.depositCents, 5000);
  assert.equal(result.bookings[0].remainingBalanceCents, 15000);
  assert.equal(result.bookings[0].protectionFeeCents, 299);
  assert.equal(result.bookings[0].commissionAssessedCents, 3000);
  assert.equal(result.bookings[0].commissionCollectedCents, 3000);
  assert.equal(result.bookings[0].outstandingServiceCents, 0);
  assert.deepEqual(result.payouts.map((p) => [p.method, p.status, p.grossCents, p.feeCents, p.netCents, p.platformFeeCents]), [
    ["standard", "paid", 1825, 0, 1825, 30],
    ["instant", "paid", 10000, 100, 9900, 0],
  ]);
  assert.equal(result.sellers[0].availableCents + result.sellers[0].paidGrossCents, 16360);
  const totals = result.reconciliation.accountTotals;
  assert.equal(totals.processing_cost, 649);
  assert.equal(totals.processing_recovery, -640);
  assert.equal(totals.commission_revenue, -3000);
  assert.equal(totals.protection_revenue, -299);
  assert.equal(totals.platform_available, 3290);
  assert.equal(totals.platform_payout_cost, 30);
  for (const entry of result.journal) assert.equal(entry.legs.reduce((sum, item) => sum + item.cents, 0), 0);
});

test("settlement and completion are independent, and partial availability cannot fund an advance", () => {
  const beforeCompletion = replayPaymentSimulation(through("deposit-settles"));
  assert.equal(beforeCompletion.sellers[0].availableCents, 0);
  assert.equal(beforeCompletion.reconciliation.accountTotals.service_held, -5000);
  const partial = replayPaymentSimulation(through("balance-capture"));
  assert.equal(partial.sellers[0].earnedPendingSettlementCents, 15000);
  assert.equal(partial.sellers[0].availableCents, 1825);
  const tryAdvance = replayPaymentSimulation([
    ...through("provider-early"),
    { ...eligibility, id: "misleading-confirmation", at: at("13","04"), standardAvailableCents: 30000, earliestStandardAt: at("13","04") },
    lastCapture("payout.standard_due", { businessId, payoutId: "only-settled" }, at("13","05")),
  ]);
  assert.equal(tryAdvance.payouts[0].grossCents, 1825);
  assert.deepEqual(tryAdvance.payouts[0].allocations, [{ chargeId: "deposit-charge", cents: 1825 }]);
  assert.equal(tryAdvance.bookings[0].status, "completed");
});

test("acquisition commission uses labor only, rounds in whole cents and caps at forty dollars", () => {
  for (const [laborCents, materialsCents, expected] of [[20000, 5000, 3000], [35000, 5000, 4000]]) {
    const input = through("completed").map((event) => event.id === "open"
      ? { ...start, quote: { ...start.quote, laborCents, materialsCents } } : event);
    const result = replayPaymentSimulation(input);
    assert.equal(result.bookings[0].commissionAssessedCents, expected);
    assert.equal(result.bookings[0].commissionCollectedCents, expected);
  }
  assert.equal(percentageCents(10, 1500), 2);
  assert.equal(percentageCents(25000, 100), 250);
});

test("direct, exact-name, invite, disputed, unknown, imported and unsupported introduction sources produce no commission", () => {
  for (const attribution of [
    { channel: "direct", introductionId: "intro-1" },
    { channel: "exact_name" }, { channel: "invite" }, { channel: "unknown" },
    { channel: "marketplace" }, { channel: "marketplace", introductionId: "unverified" },
    { channel: "marketplace", introductionId: "intro-1", ambiguousOrDisputed: true },
  ]) {
    const result = replayPaymentSimulation(exampleEvents.slice(0, 6).map((event) => event.id === "open"
      ? { ...start, quote: { ...start.quote, attribution } } : event));
    assert.equal(result.bookings[0].commissionAssessedCents, 0, attribution.channel);
    assert.equal(result.sellers[0].availableCents, 4825);
  }
  const imported = replayPaymentSimulation([
    { id: "relationship", at: at("08"), type: "relationship.recorded", businessId, customerId, source: "imported" },
    ...through("completed"),
  ]);
  assert.equal(imported.bookings[0].commissionCollectedCents, 0);
});

test("a relationship is charged once and reviewed reversal removes previously earned commission", () => {
  const second = "second-booking";
  const two = replayPaymentSimulation([
    ...through("completed"),
    lastCapture("booking.opened", {
      quote: { ...start.quote, bookingId: second, quoteId: "second-quote", holdExpiresAt: at("14","10"), startsAt: at("15") },
    }),
    lastCapture("payment.intent", { bookingId: second, intentId: "second-intent", phase: "deposit" }, at("14","06")),
    lastCapture("payment.captured", { ...deposit, id: "second-capture", at: at("14","07"), intentId: "second-intent", chargeId: "second-charge" }),
    lastCapture("booking.completed", { bookingId: second }, at("15","01")),
  ]);
  assert.deepEqual(two.bookings.map((booking) => booking.commissionAssessedCents), [3000, 0]);

  const reverted = replayPaymentSimulation([
    ...through("completed"),
    lastCapture("booking.cancelled", { bookingId, reason: "Corrected erroneous completion", cause: "completion_reverted", reviewed: true }),
  ]);
  assert.equal(reverted.bookings[0].status, "cancelled");
  assert.equal(reverted.reconciliation.accountTotals.commission_revenue, 0);
  assert.deepEqual(reverted.charges[0].refundDue, { serviceCents: 5000, protectionCents: 299 });
});

test("duplicate deliveries and resources never post twice, and a genuinely extra capture is quarantined", () => {
  const original = through("deposit-capture");
  const result = replayPaymentSimulation([
    ...original, deposit,
    { ...deposit, id: "different-delivery", at: at("09","04") },
    { ...deposit, id: "genuine-extra-charge", at: at("09","05"), chargeId: "extra-charge" },
  ]);
  assert.equal(result.outcomes["different-delivery"].status, "duplicate");
  assert.equal(result.journal.filter((entry) => entry.kind === "charge_capture").length, 1);
  assert.equal(result.charges[1].quarantine, "duplicate_capture");
  assert.deepEqual(result.charges[1].refundDue, { serviceCents: 5000, protectionCents: 299 });
  assert.throws(() => replayPaymentSimulation([...original, { ...deposit, amountCents: 6000 }]), /different content/);
  const mismatch = replayPaymentSimulation([...through("deposit-intent"), { ...deposit, amountCents: 5300 }]);
  assert.equal(mismatch.outcomes["deposit-capture"].status, "rejected");
  assert.equal(mismatch.journal.length, 0);
});

test("out-of-order settlement and refund result retry after their prerequisite arrives", () => {
  const set = { id: "settled-too-soon", type: "payment.settled", chargeId: "deposit-charge", at: at("09","02") };
  const prefix = [...through("deposit-intent"), set];
  assert.equal(replayPaymentSimulation(prefix).outcomes[set.id].status, "deferred");
  const recovered = replayPaymentSimulation([...prefix, deposit]);
  assert.equal(recovered.outcomes[set.id].status, "applied");
  assert.equal(recovered.charges[0].settled, true);
  assert.equal(recovered.journal.find((entry) => entry.kind === "charge_settlement")?.at, "2027-01-02T09:03:00.000Z");
  const resolved = replayPaymentSimulation([
    ...prefix, deposit, lastCapture("refund.resolved", { refundId: "out-of-order", outcome: "succeeded" }, at("09","10")),
    refund("out-of-order", at("09","11"), 5000, 299),
  ]);
  assert.equal(resolved.refunds[0].status, "succeeded");
  assert.equal(resolved.charges[0].serviceRemainingCents, 0);
});

test("a late or conflicted capture cannot confirm and is routed to an exact refund obligation", () => {
  for (const cause of ["expired", "conflict"]) {
    const expiry = cause === "expired" ? at("09","16") : at("09","05");
    const result = replayPaymentSimulation([
      ...through("deposit-intent"),
      lastCapture("booking.hold_closed", { bookingId, cause }, expiry),
      { ...deposit, at: expiry },
      refund("late", at("09","18"), 5000, 299),
      lastCapture("refund.resolved", { refundId: "late", outcome: "succeeded" }, at("09","19")),
    ]);
    assert.equal(result.bookings[0].status, cause);
    assert.equal(result.charges[0].quarantine, "late_or_conflicted");
    assert.equal(result.charges[0].protectionRemainingCents, 0);
    assert.equal(result.sellers[0].availableCents, 0);
    assert.equal(result.reconciliation.accountTotals.platform_pending, -184);
  }
  const exactBoundary = replayPaymentSimulation([...through("deposit-intent"), { ...deposit, at: at("09","16") }]);
  assert.equal(exactBoundary.bookings[0].status, "expired");
  assert.deepEqual(exactBoundary.charges[0].refundDue, { serviceCents: 5000, protectionCents: 299 });
});

test("professional and timely cancellation refund both components, and retry cannot overrefund", () => {
  for (const cause of ["professional", "customer_timely"]) {
    const result = replayPaymentSimulation([
      ...through("deposit-capture"),
      lastCapture("booking.cancelled", { bookingId, cause, reason: "Schedule change" }, at("09","10")),
      refund("first", at("09","11"), 5000, 299),
      refund("too-much", at("09","12"), 1, 0),
      lastCapture("refund.resolved", { refundId: "first", outcome: "failed" }, at("09","13")),
      refund("retry", at("09","14"), 5000, 299),
      lastCapture("refund.resolved", { refundId: "retry", outcome: "succeeded" }, at("09","15")),
      lastCapture("refund.resolved", { refundId: "retry", outcome: "succeeded" }, at("09","16")),
    ]);
    assert.equal(result.outcomes["request-too-much"].status, "rejected");
    assert.equal(result.journal.filter((entry) => entry.kind === "refund_success").length, 1);
    assert.equal(result.bookings[0].commissionAssessedCents, 0);
    assert.equal(result.reconciliation.accountTotals.protection_held, 0);
    assert.equal(result.reconciliation.accountTotals.service_held, 0);
  }
});

test("late deposit retention requires the frozen policy and review and earns no commission", () => {
  const base = through("deposit-settles").map((event) => event.id === "open"
    ? { ...start, quote: { ...start.quote, retainReviewedLateDeposit: true, timelyCancellationUntil: at("10") } } : event);
  const retained = replayPaymentSimulation([
    ...base,
    lastCapture("booking.cancelled", { bookingId, cause: "customer_late", reviewed: true, reason: "Reviewed late cancellation" }, at("11","30")),
  ]);
  assert.equal(retained.sellers[0].availableCents, 4825);
  assert.deepEqual(retained.charges[0].refundDue, { serviceCents: 0, protectionCents: 299 });
  assert.equal(retained.bookings[0].commissionAssessedCents, 0);
  const unreviewed = replayPaymentSimulation([
    ...base,
    lastCapture("booking.cancelled", { bookingId, cause: "customer_late", reviewed: false, reason: "Unreviewed cancellation" }, at("11","30")),
  ]);
  assert.equal(unreviewed.sellers[0].availableCents, 0);
  assert.deepEqual(unreviewed.charges[0].refundDue, { serviceCents: 5000, protectionCents: 299 });
});

test("chargeback debit is recorded once, and won or lost principal reconciles separately from fees", () => {
  const dispute = lastCapture("dispute.opened", {
    disputeId: "case-A", chargeId: "deposit-charge", serviceCents: 5000, protectionCents: 299, feeCents: 1500, reason: "Simulated chargeback",
  });
  const slice = [...through("standard-paid"), dispute, { ...dispute, id: "dispute-replay" }];
  const open = replayPaymentSimulation(slice);
  assert.equal(open.reconciliation.accountTotals.disputed_principal, 5299);
  assert.equal(open.reconciliation.accountTotals.dispute_cost, 1500);
  assert.equal(open.charges[0].platformDeficitCents, 3509);
  const won = replayPaymentSimulation([
    ...slice, lastCapture("dispute.resolved", { disputeId: "case-A", outcome: "won", returnedFeeCents: 0 }, at("14","06")),
  ]);
  assert.equal(won.reconciliation.accountTotals.disputed_principal, 0);
  assert.equal(won.reconciliation.accountTotals.dispute_cost, 1500);
  assert.equal(won.charges[0].platformDeficitCents, 0);
  const lost = replayPaymentSimulation([
    ...slice, lastCapture("dispute.resolved", { disputeId: "case-A", outcome: "lost" }, at("14","06")),
    lastCapture("transfer.reversed", { reversalId: "bad", chargeId: "deposit-charge", amountCents: 100, reason: "No unspent original funds" }, at("14","07")),
    lastCapture("reserve.funded", { fundingId: "external", amountCents: 4000, reason: "Separately funded simulated capital" }, at("14","08")),
    lastCapture("reserve.covered", { coverageId: "cover", chargeId: "deposit-charge", amountCents: 3509, reason: "Cover chargeback" }, at("14","09")),
  ]);
  assert.equal(lost.journal.filter((row) => row.kind === "chargeback_debit").length, 1);
  assert.equal(lost.outcomes[`fixture-transfer.reversed-${at("14","07")}`].status, "rejected");
  assert.equal(lost.reconciliation.accountTotals.disputed_principal, 0);
  assert.equal(lost.reconciliation.accountTotals.platform_service_loss, 5000);
  assert.equal(lost.reconciliation.accountTotals.platform_reserve, 491);
  assert.equal(lost.charges[0].platformDeficitCents, 0);
});

test("a disputed booking is restricted and any transfer reversal uses only its original unspent funds", () => {
  const dispute = lastCapture("dispute.opened", {
    disputeId: "case-reversal", chargeId: "deposit-charge", serviceCents: 2500, protectionCents: 0, feeCents: 0, reason: "Disputed appointment",
  });
  const pending = replayPaymentSimulation([...through("provider-early"), dispute]);
  assert.equal(pending.sellers[0].availableCents, 0);
  assert.equal(pending.sellers[0].restrictedCents, 1825);
  const lost = replayPaymentSimulation([
    ...through("provider-early"), dispute,
    lastCapture("dispute.resolved", { disputeId: "case-reversal", outcome: "lost" }, at("14","06")),
    lastCapture("transfer.reversed", { reversalId: "recover", chargeId: "deposit-charge", amountCents: 1825, reason: "Recover disputed transfer" }, at("14","07")),
    lastCapture("transfer.reversed", { reversalId: "recover", chargeId: "deposit-charge", amountCents: 1825, reason: "Recover disputed transfer" }, at("14","08")),
  ]);
  assert.equal(lost.reconciliation.accountTotals.platform_service_loss, 675);
  assert.equal(lost.sellers[0].availableCents, 0);
  assert.equal(lost.journal.filter((row) => row.kind === "transfer_reversal").length, 1);
});

test("failed and returned payouts restore original lots once and accept a fresh standard attempt", () => {
  const failed = lastCapture("payout.resolved", { payoutId: "standard-001", outcome: "failed" }, at("13","05"));
  const afterFailure = replayPaymentSimulation([...through("standard-schedule"), failed, failed]);
  assert.equal(afterFailure.sellers[0].availableCents, 1825);
  assert.equal(afterFailure.payouts[0].status, "failed");
  assert.equal(afterFailure.journal.filter((row) => row.kind === "payout_failed_return").length, 1);
  const retry = replayPaymentSimulation([
    ...through("standard-schedule"), failed,
    lastCapture("payout.standard_due", { payoutId: "retry", businessId }, at("13","06")),
    lastCapture("payout.resolved", { payoutId: "retry", outcome: "paid", platformFeeCents: 30 }, at("13","07")),
    lastCapture("payout.returned", { payoutId: "retry", returnedGrossCents: 1825, returnedPlatformFeeCents: 30 }, at("13","10")),
    lastCapture("payout.returned", { payoutId: "retry", returnedGrossCents: 1825, returnedPlatformFeeCents: 30 }, at("13","11")),
  ]);
  assert.equal(retry.payouts[1].status, "returned");
  assert.equal(retry.payouts[1].feeCents, 0);
  assert.equal(retry.sellers[0].availableCents, 1825);
  assert.equal(retry.reconciliation.accountTotals.platform_payout_cost, 0);
});

test("instant cashout requires an eligible destination, consent, a fresh estimate and daily capacity", () => {
  for (const overrides of [
    { verified: false }, { supportedCountry: false }, { instantDestination: false }, { providerOnline: false },
    { restricted: true }, { instantAllowedAfter: at("14","30") }, { instantAvailableCents: 9999 },
  ]) {
    const modified = [...through("platform-limit"), { ...eligibility, ...overrides }, exampleEvents.find((event) => event.id === "instant-disclosed")];
    assert.equal(replayPaymentSimulation(modified).outcomes["instant-disclosed"].status, "rejected");
  }
  const premature = replayPaymentSimulation([
    ...through("provider-later"),
    { ...exampleEvents.find((event) => event.id === "instant-approved"), at: at("14","02") },
    exampleEvents.find((event) => event.id === "instant-disclosed"),
  ]);
  assert.equal(premature.outcomes["instant-approved"].status, "rejected");
  assert.equal(premature.payouts.length, 1);
  const exposed = replayPaymentSimulation(through("instant-disclosed"));
  assert.equal(exposed.payouts.length, 1);
  assert.equal(exposed.cashoutQuotes[0].netCents, 9900);
  assert.equal(exposed.cashoutQuotes[0].arrivalEstimate, "2027-01-02T14:32:00.000Z");
  const changed = replayPaymentSimulation([
    ...through("instant-disclosed"), { ...eligibility, id: "new-fee", instantFeeBasisPoints: 150, at: at("14","03") },
    { ...exampleEvents.find((event) => event.id === "instant-approved"), at: at("14","04") },
  ]);
  assert.equal(changed.outcomes["instant-approved"].status, "rejected");
  const limited = replayPaymentSimulation([
    ...exampleEvents.map((event) => event.id === "platform-limit" ? { ...event, dailyLimitCents: 11000 } : event),
    lastCapture("payout.instant_quote", { businessId, quoteId: "above-cap", grossCents: 1100 }),
  ]);
  assert.equal(limited.outcomes[`fixture-payout.instant_quote-${at("14","05")}`].status, "rejected");
});

test("a central-midnight limit refresh and a first standard payout delay are modeled independently", () => {
  const standardEarly = replayPaymentSimulation([
    ...through("provider-early"),
    lastCapture("payout.standard_due", { payoutId: "early-attempt", businessId }, at("13","03")),
  ]);
  assert.equal(standardEarly.payouts.length, 0);
  const events = exampleEvents.map((event) => event.id === "platform-limit" ? { ...event, dailyLimitCents: 10000 } : event);
  const fresh = { ...eligibility, id: "new-day", at: "2027-01-03T06:00:00Z", validUntil: "2027-01-03T07:00:00Z",
    standardAvailableCents: 4535, instantAvailableCents: 4535 };
  const result = replayPaymentSimulation([
    ...events, fresh,
    lastCapture("payout.instant_quote", { businessId, quoteId: "next-central-day", grossCents: 2000 }, "2027-01-03T06:01:00Z"),
  ]);
  assert.equal(result.cashoutQuotes.at(-1)?.id, "next-central-day");
});
