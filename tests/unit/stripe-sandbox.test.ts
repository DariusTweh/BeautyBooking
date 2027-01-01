import assert from "node:assert/strict";
import { test } from "node:test";
import Stripe from "stripe";
import { sandboxConfig } from "../../src/lib/stripe-sandbox/config.ts";
import { inspectConnectedAccount } from "../../src/lib/stripe-sandbox/connect.ts";
import { checkoutParameters } from "../../src/lib/stripe-sandbox/checkout.ts";
import { verifySandboxEvent } from "../../src/lib/stripe-sandbox/webhook.ts";
import { allocatePayout, verifiedInstantPricing } from "../../src/lib/stripe-sandbox/payouts.ts";
import { releaseAmounts, safeIdempotencyWindow } from "../../src/lib/stripe-sandbox/worker.ts";
import { refundRetry, type CheckoutRow } from "../../src/lib/stripe-sandbox/store.ts";

const env = {
  STRIPE_SANDBOX_ENABLED: "true",
  STRIPE_SANDBOX_SECRET_KEY: "sk_test_fixtureOnly",
  STRIPE_SANDBOX_WEBHOOK_SECRET: "whsec_fixtureOnly",
  STRIPE_SANDBOX_PLATFORM_ACCOUNT: "acct_sandbox123",
  STRIPE_SANDBOX_DATABASE_URL: "postgresql://beauty_sandbox_worker:fixture@127.0.0.1:54322/postgres",
  STRIPE_SANDBOX_APP_ORIGIN: "http://127.0.0.1:3000",
};
const config = sandboxConfig(env)!;

test("sandbox configuration fails closed for live keys, remote databases and privileged logins", () => {
  assert.equal(sandboxConfig({ ...env, STRIPE_SANDBOX_ENABLED: "false" }), null);
  assert.equal(config.legacySelfOnboarding, false);
  assert.equal(sandboxConfig({ ...env, STRIPE_SANDBOX_LEGACY_SELF_ONBOARDING: "true" })?.legacySelfOnboarding, true);
  for (const overrides of [
    { STRIPE_SANDBOX_SECRET_KEY: "sk_live_example" }, { STRIPE_SANDBOX_SECRET_KEY: "rk_live_example" },
    { STRIPE_SANDBOX_DATABASE_URL: env.STRIPE_SANDBOX_DATABASE_URL.replace("127.0.0.1", "example.test") },
    { STRIPE_SANDBOX_DATABASE_URL: env.STRIPE_SANDBOX_DATABASE_URL.replace("beauty_sandbox_worker", "postgres") },
    { STRIPE_SANDBOX_APP_ORIGIN: "https://example.test" },
  ]) assert.throws(() => sandboxConfig({ ...env, ...overrides }));
});

test("hosted sandbox requires explicit staging, restricted TLS database and HTTPS origin", () => {
  const staging = {
    ...env,
    F1_DEPLOYMENT_ENV: "staging",
    VERCEL_ENV: "preview",
    FAVORED_STAGING_SUPABASE_REF: "abcdefghijklmnopqrst",
    NEXT_PUBLIC_SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
    STRIPE_SANDBOX_HOSTED_ENABLED: "true",
    STRIPE_SANDBOX_DIRECT_ENABLED: "true",
    STRIPE_SANDBOX_DIRECT_ACCOUNT: "acct_verifiedMerchant",
    STRIPE_SANDBOX_DIRECT_BUSINESS: "f0000000-1000-4000-8000-000000000000",
    STRIPE_SANDBOX_CONNECT_WEBHOOK_SECRET: "whsec_connectedFixture",
    STRIPE_SANDBOX_DATABASE_URL: "postgresql://beauty_sandbox_worker.abcdefghijklmnopqrst:fixture@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=verify-full",
    STRIPE_SANDBOX_DATABASE_CA: "-----BEGIN CERTIFICATE-----\nfixture\n-----END CERTIFICATE-----",
    STRIPE_SANDBOX_APP_ORIGIN: "https://beauty-booking-staging-preview.vercel.app",
    NEXT_PUBLIC_APP_ORIGIN: "https://beauty-booking-staging-preview.vercel.app",
  };
  const hosted = sandboxConfig(staging);
  assert.equal(hosted?.origin, staging.NEXT_PUBLIC_APP_ORIGIN);
  assert.equal(hosted?.direct?.account, staging.STRIPE_SANDBOX_DIRECT_ACCOUNT);
  for (const override of [
    { STRIPE_SANDBOX_HOSTED_ENABLED: "false" },
    { STRIPE_SANDBOX_MERCHANT_SELF_ONBOARDING: "true" },
    { STRIPE_SANDBOX_SECRET_KEY: "sk_live_fixture" },
    { STRIPE_SANDBOX_DIRECT_ACCOUNT: "" },
    { STRIPE_SANDBOX_CONNECT_WEBHOOK_SECRET: "" },
    { VERCEL_ENV: "production" },
    { STRIPE_SANDBOX_APP_ORIGIN: "https://another.example" },
    { STRIPE_SANDBOX_DATABASE_URL: staging.STRIPE_SANDBOX_DATABASE_URL.replace("abcdefghijklmnopqrst", "yexvdwjftmwnykexmgda") },
    { STRIPE_SANDBOX_DATABASE_URL: staging.STRIPE_SANDBOX_DATABASE_URL.replace("verify-full", "disable") },
  ]) assert.throws(() => sandboxConfig({ ...staging, ...override }));
});

test("sandbox Connect readiness allows future requirements and blocks current or past-due requirements", async () => {
  const account = {
    id: "acct_connected",
    livemode: false,
    identity: { country: "US" },
    defaults: { currency: "usd" },
    configuration: { recipient: { capabilities: { stripe_balance: {
      stripe_transfers: { status: "active" },
      payouts: { status: "active" },
    } } } },
    requirements: { entries: [{ minimum_deadline: { status: "eventually_due" } }] },
  };
  const stripe = {
    accounts: { retrieve: async () => ({ id: config.platform }) },
    balance: { retrieve: async () => ({ livemode: false }) },
    v2: { core: { accounts: { retrieve: async () => account } } },
  } as unknown as Stripe;

  assert.equal((await inspectConnectedAccount(stripe, config, account.id)).ready, true);
  for (const status of ["currently_due", "past_due"]) {
    account.requirements.entries[0].minimum_deadline.status = status;
    assert.equal((await inspectConnectedAccount(stripe, config, account.id)).ready, false);
  }
  account.requirements.entries[0].minimum_deadline.status = "eventually_due";
  account.configuration.recipient.capabilities.stripe_balance.payouts.status = "restricted";
  assert.equal((await inspectConnectedAccount(stripe, config, account.id)).ready, false);
});

test("strictly signed raw test events pass; stale, altered, unsigned and live events fail", () => {
  const stripe = new Stripe(config.key);
  const raw = JSON.stringify({
    id: "evt_fixture", type: "payment_intent.succeeded", livemode: false, data: { object: { id: "pi_fixture" } },
  });
  const signature = stripe.webhooks.generateTestHeaderString({ payload: raw, secret: config.webhookSecret });
  assert.equal(verifySandboxEvent(stripe, Buffer.from(raw), signature, config).id, "evt_fixture");
  assert.throws(() => verifySandboxEvent(stripe, `${raw} `, signature, config));
  assert.throws(() => verifySandboxEvent(stripe, raw, "", config));
  const stale = stripe.webhooks.generateTestHeaderString({ payload: raw, secret: config.webhookSecret, timestamp: 1 });
  assert.throws(() => verifySandboxEvent(stripe, raw, stale, config));
  const live = raw.replace('"livemode":false', '"livemode":true');
  const liveSignature = stripe.webhooks.generateTestHeaderString({ payload: live, secret: config.webhookSecret });
  assert.throws(() => verifySandboxEvent(stripe, live, liveSignature, config), /sandbox object/);
});

test("Checkout freezes separate cents and card-only test payment with a valid provider expiry and earlier booking hold", () => {
  const now = Date.parse("2027-01-01T12:00:00Z");
  const row: CheckoutRow = {
    id: "attempt", snapshot_id: "snapshot", phase: "deposit", amount: 5299, session_id: null, status: "creating",
    expires_at: new Date(now + 900000), consent_at: new Date(now), booking_id: "booking", deposit: 5000,
    protection: 299, labor: 20000, materials: 0, business_id: "studio", customer_id: "customer",
    quote_id: "quote", currency: "usd", cancellation_terms: "Test only",
  };
  const params = checkoutParameters(row, config.origin, now);
  assert.deepEqual(params.allowed_payment_method_types, ["card"]);
  assert.deepEqual(params.line_items?.map((line) => line.price_data?.unit_amount), [5000, 299]);
  assert.equal(params.expires_at, now / 1000 + 31 * 60);
  assert.equal(params.client_reference_id, row.id);
  assert.equal(params.payment_intent_data?.metadata?.c2_attempt, row.id);
  assert.throws(() => checkoutParameters(row, config.origin, +row.expires_at), /deadline/);
  assert.deepEqual(checkoutParameters({ ...row, phase: "balance", amount: 15000 }, config.origin, now)
    .line_items?.map((line) => line.price_data?.unit_amount), [15000]);
});

test("release, payout lots, provider fees and idempotency guard exact cents and forbid advances", () => {
  assert.deepEqual(releaseAmounts(5000, 5299, 184, 3000), { amount: 1826, serviceProcessing: 174, commission: 3000 });
  assert.deepEqual(allocatePayout([{ job_id: "deposit", available: 1826 }, { job_id: "balance", available: 14535 }], 2000),
    [{ job: "deposit", cents: 1826 }, { job: "balance", cents: 174 }]);
  assert.throws(() => allocatePayout([{ job_id: "deposit", available: 1826 }], 1827), /settled/);
  assert.equal(verifiedInstantPricing(25000, 24750, 24999, 100), null);
  assert.equal(verifiedInstantPricing(25000, 24749, 25000, 100), null);
  assert.deepEqual(verifiedInstantPricing(25000, 24750, 25000, 100), { gross: 25000, fee: 250, net: 24750 });
  assert.equal(safeIdempotencyWindow(new Date(0), 20 * 3600000), false);
});

test("the local direct pilot requires a separate merchant and scopes connected signatures", () => {
  const directEnv = {
    ...env,
    STRIPE_SANDBOX_DIRECT_ENABLED: "true",
    STRIPE_SANDBOX_DIRECT_ACCOUNT: "acct_directMerchant",
    STRIPE_SANDBOX_DIRECT_BUSINESS: "eef33ba8-595e-4204-84ce-34c8993202d5",
    STRIPE_SANDBOX_CONNECT_WEBHOOK_SECRET: "whsec_connectedFixture",
  };
  assert.throws(() => sandboxConfig({ ...directEnv, STRIPE_SANDBOX_DIRECT_ACCOUNT: config.platform }));
  assert.throws(() => sandboxConfig({ ...directEnv, STRIPE_SANDBOX_CONNECT_WEBHOOK_SECRET: "" }));
  const settings = sandboxConfig(directEnv)!;
  const stripe = new Stripe(settings.key);
  const payload = JSON.stringify({ id: "evt_direct", account: settings.direct?.account, livemode: false });
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: settings.connectWebhookSecret! });
  assert.equal(verifySandboxEvent(stripe, payload, header, settings, true).account, settings.direct?.account);
  assert.throws(() => verifySandboxEvent(stripe, payload, header, settings));
  const platform = JSON.stringify({ id: "evt_platform", livemode: false });
  const platformHeader = stripe.webhooks.generateTestHeaderString({ payload: platform, secret: settings.connectWebhookSecret! });
  assert.throws(() => verifySandboxEvent(stripe, platform, platformHeader, settings, true));
});

test("Favored production sandbox requires its dedicated business, origin, test credentials and Connect signing secret", () => {
  const origin = "https://beauty-booking-staging-beta.vercel.app";
  const business = "f0000000-1000-4000-8000-000000000000";
  const production = {
    ...env,
    VERCEL_ENV: "production",
    F1_DEPLOYMENT_ENV: "production",
    LIVE_PAYMENTS_ENABLED: "false",
    FAVORED_HOSTED_SANDBOX_BUSINESS: business,
    NEXT_PUBLIC_SUPABASE_URL: "https://yexvdwjftmwnykexmgda.supabase.co",
    NEXT_PUBLIC_APP_ORIGIN: origin,
    STRIPE_SANDBOX_APP_ORIGIN: origin,
    STRIPE_SANDBOX_HOSTED_ENABLED: "true",
    STRIPE_SANDBOX_LEGACY_SELF_ONBOARDING: "true",
    STRIPE_SANDBOX_MERCHANT_SELF_ONBOARDING: "true",
    STRIPE_SANDBOX_CONNECT_WEBHOOK_SECRET: "whsec_connectFixture",
    STRIPE_SANDBOX_DATABASE_URL: "postgresql://beauty_sandbox_worker.yexvdwjftmwnykexmgda:fixture@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=verify-full",
    STRIPE_SANDBOX_DATABASE_CA: "-----BEGIN CERTIFICATE-----\nfixture",
  };
  assert.equal(sandboxConfig(production)?.hostedBusiness, business);
  assert.equal(sandboxConfig(production)?.legacySelfOnboarding, false);
  assert.equal(sandboxConfig(production)?.direct, null);
  for (const override of [
    { FAVORED_HOSTED_SANDBOX_BUSINESS: undefined },
    { STRIPE_SANDBOX_CONNECT_WEBHOOK_SECRET: "" },
    { LIVE_PAYMENTS_ENABLED: "true" },
    { STRIPE_SANDBOX_SECRET_KEY: "sk_live_fixture" },
    { STRIPE_SANDBOX_APP_ORIGIN: "https://untrusted.example" },
    { STRIPE_SANDBOX_DATABASE_URL: env.STRIPE_SANDBOX_DATABASE_URL },
  ]) assert.throws(() => sandboxConfig({ ...production, ...override }));
});


test("refund retries distinguish provider throttling, merchant funding and permanent request errors", () => {
  assert.deepEqual(refundRetry({ type: "StripeInvalidRequestError", code: "balance_insufficient" }), {
    failure: "SandboxMerchantRefundUnfunded", delaySeconds: 1800, waiting: true,
  });
  assert.equal(refundRetry({ type: "StripeRateLimitError", headers: { "retry-after": "480" } }).delaySeconds, 480);
  assert.equal(refundRetry({ type: "StripeConnectionError" }).delaySeconds, 120);
  assert.deepEqual(refundRetry({
    type: "StripeInvalidRequestError", code: "parameter_unknown", param: "refund_application_fee",
    requestId: "req_fixture", message: "Private provider data",
  }), {
    failure: "StripeInvalidRequestError code=parameter_unknown param=refund_application_fee request=req_fixture",
    delaySeconds: null,
    waiting: false,
  });
});
