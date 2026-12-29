import assert from "node:assert/strict";
import { test } from "node:test";
import { rewardQuote } from "../../src/lib/reward-pricing.ts";

test("both reward methods preserve principal and reduce the customer charge by five dollars", () => {
  assert.deepEqual(rewardQuote(15_000, 5_000, "full_supplement"), {
    service: 15_000, deposit: 5_000, fee: 299, supplement: 500, customer: 4_799, remaining: 10_000, savings: 500,
  });
  assert.deepEqual(rewardQuote(15_000, 5_000, "fee_waiver"), {
    service: 15_000, deposit: 5_000, fee: 0, supplement: 201, customer: 4_799, remaining: 10_000, savings: 500,
  });
  assert.equal(rewardQuote(500, 250, "fee_waiver"), null);
});
