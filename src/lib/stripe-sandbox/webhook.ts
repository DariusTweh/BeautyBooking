import type Stripe from "stripe";
import type { Client } from "pg";
import { merchantForOnboarding } from "./merchant-enrollment.ts";
import { assertTestObject, type SandboxConfig } from "./config.ts";

const supported = new Set([
  "application_fee.created", "application_fee.refunded",
  "checkout.session.completed", "checkout.session.expired", "payment_intent.succeeded", "payment_intent.payment_failed",
  "charge.refunded", "refund.created", "refund.updated", "refund.failed",
  "charge.dispute.created", "charge.dispute.updated", "charge.dispute.closed", "charge.dispute.funds_withdrawn",
  "charge.dispute.funds_reinstated", "transfer.created", "transfer.updated", "transfer.reversed",
  "radar.early_fraud_warning.created", "radar.early_fraud_warning.updated",
  "payout.created", "payout.updated", "payout.paid", "payout.failed", "payout.canceled",
]);

const merchantEvents = new Set([
  "checkout.session.completed", "checkout.session.expired", "payment_intent.succeeded", "payment_intent.payment_failed",
  "charge.refunded", "refund.created", "refund.updated", "refund.failed",
  "charge.dispute.created", "charge.dispute.updated", "charge.dispute.closed", "charge.dispute.funds_withdrawn",
  "charge.dispute.funds_reinstated", "payout.created", "payout.updated", "payout.paid", "payout.failed", "payout.canceled",
  "radar.early_fraud_warning.created", "radar.early_fraud_warning.updated",
]);

export function verifySandboxEvent(stripe: Stripe, raw: string | Buffer, signature: string, config: SandboxConfig, connect = false) {
  const secret = connect ? config.connectWebhookSecret : config.webhookSecret;
  if (!secret) throw new Error("The sandbox event destination is not configured.");
  const event = stripe.webhooks.constructEvent(raw, signature, secret);
  assertTestObject(event);
  if (connect && (!event.account || event.account === config.platform)) throw new Error("A connected-account event is required.");
  if (config.hosted && !config.hostedBusiness && connect && event.account !== config.direct?.account) {
    throw new Error("The connected event does not belong to the approved staging merchant.");
  }
  return event;
}

export async function storeSandboxEvent(db: Client, event: Stripe.Event, platform: string, connect = false, config?: SandboxConfig) {
  if (connect && config?.hostedBusiness) {
    const merchant = await merchantForOnboarding(db, config, config.hostedBusiness);
    if (!merchant || event.account !== merchant.account_id) return;
  }
  if (!supported.has(event.type)) return;
  const connected = event.account;
  if (connected && connected !== platform) {
    const merchant = connect && merchantEvents.has(event.type) &&
      (await db.query("select 1 from stripe_sandbox.merchant_accounts where account_id=$1", [connected])).rowCount;
    if (!merchant) {
      if (!event.type.startsWith("payout.")) return;
      const result = await db.query("select 1 from stripe_sandbox.sellers where account_id=$1", [connected]);
      if (!result.rowCount) return;
    }
  }
  const object = event.data.object as { id?: string };
  if (!object.id || !/^[A-Za-z0-9_]{3,255}$/.test(object.id) || !event.id.startsWith("evt_")) {
    throw new Error("Invalid sandbox event identifiers.");
  }
  const args = [event.id, event.type, connected ?? platform, object.id, event.created];
  await db.query(`insert into stripe_sandbox.inbox (id,kind,account_id,object_id,provider_created)
    values ($1,$2,$3,$4,$5) on conflict (id) do nothing`, args);
  const present = await db.query(`select 1 from stripe_sandbox.inbox
    where id=$1 and kind=$2 and account_id=$3 and object_id=$4 and provider_created=$5`, args);
  if (!present.rowCount) throw new Error("Conflicting provider event identity.");
}
