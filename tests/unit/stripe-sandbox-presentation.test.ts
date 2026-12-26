import assert from "node:assert/strict";
import test from "node:test";
import { isVerifyingCheckout } from "../../src/lib/stripe-sandbox/presentation.ts";

test("Checkout return waits for the matching persisted installment to reconcile", () => {
  assert.equal(isVerifyingCheckout(true, false, "awaiting_confirmation", ["deposit"]), true);
  assert.equal(isVerifyingCheckout(true, false, "completed", ["balance"]), true);
  assert.equal(isVerifyingCheckout(true, false, "completed", ["deposit"]), false);
  assert.equal(isVerifyingCheckout(true, false, "confirmed", []), false);
});

test("the return query alone does not change payment state or the stylist screen", () => {
  assert.equal(isVerifyingCheckout(true, false, "awaiting_confirmation", []), false);
  assert.equal(isVerifyingCheckout(false, false, "awaiting_confirmation", ["deposit"]), false);
  assert.equal(isVerifyingCheckout(true, true, "awaiting_confirmation", ["deposit"]), false);
});
