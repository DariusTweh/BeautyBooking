import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { requestLimitDistributed } from "../../src/lib/request-limits.ts";
import { validResendSignature } from "../../src/lib/resend-webhook.ts";

test("F2 distributed limiter keeps a safe local fallback when Redis is not configured", async () => {
  const priorUrl = process.env.UPSTASH_REDIS_REST_URL;
  const priorToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
  try {
    const first = await requestLimitDistributed("f2-fallback", 1, 1_000, 10_000);
    const second = await requestLimitDistributed("f2-fallback", 1, 1_000, 10_001);
    assert.equal(first.source, "local");
    assert.equal(first.allowed, true);
    assert.equal(second.allowed, false);
  } finally {
    if (priorUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL; else process.env.UPSTASH_REDIS_REST_URL = priorUrl;
    if (priorToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN; else process.env.UPSTASH_REDIS_REST_TOKEN = priorToken;
  }
});

test("F2 Resend webhook signature accepts only fresh signed payloads", () => {
  const secret = `whsec_${Buffer.from("f2-test-secret").toString("base64")}`;
  const body = JSON.stringify({ type: "email.delivered", data: { email_id: "re_test" } });
  const id = "msg_f2";
  const timestamp = String(Math.floor(Date.now() / 1000));
  const encoded = secret.slice(6);
  const signature = createHmac("sha256", Buffer.from(encoded, "base64"))
    .update(`${id}.${timestamp}.${body}`).digest("base64");
  assert.equal(validResendSignature(body, id, timestamp, `v1,${signature}`, secret), true);
  assert.equal(validResendSignature(body, id, timestamp, "v1,invalid", secret), false);
  assert.equal(validResendSignature(body, id, String(Number(timestamp) - 301), `v1,${signature}`, secret), false);
});
