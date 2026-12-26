import assert from "node:assert/strict";
import test from "node:test";
import Stripe from "stripe";
import { stripeSignatureFailure } from "../../supabase/functions/stripe-sandbox-webhook/verify-signature.ts";

const stripe = new Stripe("unused-test-fixture");
const secret = "whsec_fixture_not_a_real_secret";
const now = 1_700_000_000;
const encoder = new TextEncoder();
const payload = '{ "type": "checkout.session.completed", "name": "café" }\n';
const raw = encoder.encode(payload);

function signedHeader(timestamp = now, signingSecret = secret) {
  return stripe.webhooks.generateTestHeaderString({ payload, timestamp, secret: signingSecret });
}

test("verifies exact UTF-8 bytes using the full Stripe signing secret", async () => {
  assert.equal(await stripeSignatureFailure(raw, signedHeader(), secret, now), null);
  assert.equal(await stripeSignatureFailure(encoder.encode(payload.trim()), signedHeader(), secret, now), "hmac_mismatch");
  assert.equal(await stripeSignatureFailure(raw, signedHeader(now, secret.slice(6)), secret, now), "hmac_mismatch");
});

test("distinguishes a missing signature header from a malformed timestamp", async () => {
  assert.equal(await stripeSignatureFailure(raw, null, secret, now), "missing_signature_header");
  assert.equal(await stripeSignatureFailure(raw, "v1=bad", secret, now), "invalid_timestamp");
  assert.equal(await stripeSignatureFailure(raw, "t=1.7e9,v1=bad", secret, now), "invalid_timestamp");
});

test("enforces the five-minute window in both directions", async () => {
  for (const offset of [-301, 301]) {
    assert.equal(await stripeSignatureFailure(raw, signedHeader(now + offset), secret, now), "expired_timestamp");
  }
  for (const offset of [-300, 300]) {
    assert.equal(await stripeSignatureFailure(raw, signedHeader(now + offset), secret, now), null);
  }
});

test("requires a matching v1 signature and checks multiple candidates", async () => {
  const signature = signedHeader().split(",")[1].slice(3);
  const wrongSignature = "0".repeat(64);
  assert.equal(await stripeSignatureFailure(raw, `t=${now},v1=${wrongSignature}`, secret, now), "hmac_mismatch");
  assert.equal(await stripeSignatureFailure(raw, `t=${now},v0=${signature},v1=bad`, secret, now), "hmac_mismatch");
  assert.equal(await stripeSignatureFailure(raw, `t=${now},v1=bad,v1=${wrongSignature},v1=${signature}`, secret, now), null);
});
