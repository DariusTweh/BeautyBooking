import assert from "node:assert/strict";
import { test } from "node:test";
import { requestLimit } from "../../src/lib/request-limits.ts";
import { runtimeEnv } from "../../src/lib/runtime-env.ts";

test("F1 deployment configuration fails closed for live money and marketplace discovery", () => {
  assert.throws(() => runtimeEnv({ F1_DEPLOYMENT_ENV: "staging", NEXT_PUBLIC_APP_ORIGIN: "http://staging.example", LIVE_PAYMENTS_ENABLED: "false", MARKETPLACE_DISCOVERY_ENABLED: "false" }));
  assert.throws(() => runtimeEnv({ F1_DEPLOYMENT_ENV: "local", NEXT_PUBLIC_APP_ORIGIN: "http://127.0.0.1:3000", LIVE_PAYMENTS_ENABLED: "true", MARKETPLACE_DISCOVERY_ENABLED: "false" }));
  assert.throws(() => runtimeEnv({ F1_DEPLOYMENT_ENV: "local", NEXT_PUBLIC_APP_ORIGIN: "http://127.0.0.1:3000", LIVE_PAYMENTS_ENABLED: "false", MARKETPLACE_DISCOVERY_ENABLED: "true" }));
  const staging = {
    F1_DEPLOYMENT_ENV: "staging",
    NEXT_PUBLIC_APP_ORIGIN: "https://staging.example",
    NEXT_PUBLIC_SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
    FAVORED_STAGING_SUPABASE_REF: "abcdefghijklmnopqrst",
  };
  assert.equal(runtimeEnv(staging).F1_DEPLOYMENT_ENV, "staging");
  assert.throws(() => runtimeEnv({ VERCEL_ENV: "preview" }), /explicit staging/);
  assert.throws(() => runtimeEnv({ ...staging, VERCEL_ENV: "production" }), /Preview/);
  assert.throws(() => runtimeEnv({ ...staging, NEXT_PUBLIC_SUPABASE_URL: "https://yexvdwjftmwnykexmgda.supabase.co",
    FAVORED_STAGING_SUPABASE_REF: "yexvdwjftmwnykexmgda" }), /pinned Supabase/);
  assert.throws(() => runtimeEnv({ ...staging, SMS_NOTIFICATIONS_ENABLED: "true" }), /SMS delivery/);
  assert.throws(() => runtimeEnv({ ...staging, F1_NOTIFICATION_DATABASE_URL:
    "postgresql://beauty_notification_worker.yexvdwjftmwnykexmgda:fixture@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=verify-full" }), /pinned Supabase/);
});

test("request limiter returns deterministic remaining capacity and reset", () => {
  const first = requestLimit("f1-test", 2, 60_000, 10_000);
  const second = requestLimit("f1-test", 2, 60_000, 10_001);
  const third = requestLimit("f1-test", 2, 60_000, 10_002);
  assert.equal(first.allowed, true);
  assert.equal(second.remaining, 0);
  assert.equal(third.allowed, false);
  assert.equal(third.resetAt, 70_000);
  assert.equal(requestLimit("f1-test", 2, 60_000, 70_001).allowed, true);
});

test("Resend sender supports an email address with a display name", () => {
  assert.equal(runtimeEnv({ EMAIL_FROM: "Beauty Booking <verified@example.com>" }).EMAIL_FROM,
    "Beauty Booking <verified@example.com>");
  assert.throws(() => runtimeEnv({ EMAIL_FROM: "Beauty Booking\n<verified@example.com>" }), /EMAIL_FROM/);
});
