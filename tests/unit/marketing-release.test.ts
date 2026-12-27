import assert from "node:assert/strict";
import test from "node:test";
import { marketingReleaseStatus } from "../../src/lib/marketing-release.ts";

test("an unapproved offer stays off a public production target even with sandbox staging configuration", () => {
  assert.equal(marketingReleaseStatus(undefined, { VERCEL_ENV: "production", F1_DEPLOYMENT_ENV: "staging" }), null);
  assert.equal(marketingReleaseStatus("false", { F1_DEPLOYMENT_ENV: "production", NODE_ENV: "development" }), null);
  assert.equal(marketingReleaseStatus(undefined, { NODE_ENV: "production" }), null);
});

test("local development and Vercel Preview label unapproved offers as planned", () => {
  assert.equal(marketingReleaseStatus(undefined, { NODE_ENV: "development" }), "preview");
  assert.equal(marketingReleaseStatus("TRUE", { VERCEL_ENV: "preview", NODE_ENV: "production" }), "preview");
});

test("explicit launch approval activates the copy", () => {
  assert.equal(marketingReleaseStatus("true", { VERCEL_ENV: "production", NODE_ENV: "production" }), "live");
});
