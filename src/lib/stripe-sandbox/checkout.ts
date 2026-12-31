import type Stripe from "stripe";
import type { Client } from "pg";
import { assertTestObject, type SandboxConfig } from "./config.ts";
import { directAccountForBooking, inspectSandboxMerchant } from "./merchant.ts";
import { merchantForOnboarding } from "./merchant-enrollment.ts";
import { checkoutSelect, one, type CheckoutRow } from "./store.ts";

export function checkoutParameters(row: CheckoutRow, origin: string, now = Date.now()): Stripe.Checkout.SessionCreateParams {
  if (now >= row.expires_at.getTime()) throw new Error("The booking checkout deadline passed.");
  const base = `${origin}/bookings/${row.booking_id}`;
  const item = (name: string, cents: number): Stripe.Checkout.SessionCreateParams.LineItem => ({
    price_data: { currency: "usd", product_data: { name }, unit_amount: cents }, quantity: 1,
  });
  return {
    mode: "payment",
    currency: "usd",
    allowed_payment_method_types: ["card"],
    wallet_options: { link: { display: "never" } },
    line_items: row.reward_settlement_id ? [item("Sandbox rewarded appointment deposit · $5 welcome reward applied",row.amount)] : row.phase === "deposit" ? [
      ...(row.deposit ? [item("Sandbox appointment deposit", row.deposit)] : []),
      item(row.merchant_account_id ? "Sandbox booking fee" : "Sandbox booking protection fee", row.protection),
    ] : [item(row.invoice_revision ? "Reviewed Favored appointment invoice" : "Sandbox remaining service balance", row.amount)],
    client_reference_id: row.id,
    metadata: { c2_attempt: row.id, ...(row.reward_settlement_id ? {reward_settlement:row.reward_settlement_id} : {}) },
    ...(row.merchant_account_id ? { integration_identifier: "favored-direct-sandbox-kqpvhnzt" } : {}),
    payment_intent_data: {
      metadata: { c2_attempt: row.id, ...(row.reward_settlement_id ? {reward_settlement:row.reward_settlement_id} : {}) },
      ...(row.merchant_account_id ? { ...(row.phase === "deposit" ? { application_fee_amount: row.reward_settlement_id ? 0 : row.protection } : {}) } :
        { transfer_group: `sandbox_${row.booking_id}` }),
    },
    // A hosted Checkout Session has a 30-minute lower limit. The DB hold
    // remains authoritative and the worker expires stale Sessions explicitly.
    expires_at: Math.floor(row.consent_at.getTime() / 1000) + (row.merchant_account_id ? 61 : 31) * 60,
    success_url: `${base}?sandbox=review`,
    cancel_url: `${base}?sandbox=cancelled`,
    custom_text: { submit: { message: "Stripe sandbox. Use a test card. This does not move real money." } },
  };
}

export async function ensureCheckout(
  db: Client, stripe: Stripe, config: SandboxConfig, actor: string, booking: string, quote: string, installment: "deposit" | "balance", invoiceRevision?: string, reviewedMethods?: string[],
) {
  const context = await one<{ business_id: string }>(db,
    "select business_id from stripe_sandbox.checkout_context($1,$2)", [booking, actor]);
  if (!context) throw Object.assign(new Error("The booking is unavailable."), { code: "42501" });
  const merchant = await directAccountForBooking(db, config, booking, context.business_id);
  const approved = config.hosted ? await merchantForOnboarding(db, config, context.business_id) : undefined;
  if (config.hosted && (!merchant || merchant !== approved?.account_id)) {
    throw new Error("Hosted Checkout requires the approved merchant and business.");
  }
  const prepared = invoiceRevision && installment === "balance" && merchant
    ? await one<{ id: string }>(db, "select stripe_sandbox.prepare_invoice_checkout($1,$2,$3,$4,$5) as id",
      [actor, booking, quote, merchant, invoiceRevision])
    : reviewedMethods && installment === "deposit"
      ? await one<{ id: string }>(db, "select stripe_sandbox.prepare_reviewed_deposit($1,$2,$3,$4,$5) as id",
        [actor, booking, quote, merchant, reviewedMethods])
      : await one<{ id: string }>(db, "select stripe_sandbox.prepare_checkout($1,$2,$3,$4,$5) as id",
        [actor, booking, quote, installment, merchant]);
  if (!prepared) throw new Error("The checkout could not be prepared.");
  return openPreparedCheckout(db, stripe, config, actor, prepared.id, "sandbox-checkout");
}

async function openPreparedCheckout(
  db: Client, stripe: Stripe, config: SandboxConfig, actor: string, attempt: string, operation: string,
) {
  const row = await one<CheckoutRow>(db, `${checkoutSelect} where c.id=$1 and s.customer_id=$2`, [attempt, actor]);
  if (!row || !["creating", "open"].includes(row.status) || row.expires_at.getTime() <= Date.now()) throw new Error("The booking checkout deadline passed.");
  const merchant = row.merchant_account_id;
  if (merchant && !(await inspectSandboxMerchant(stripe, merchant)).ready) {
    throw new Error("The original Stripe merchant is restricted.");
  }
  const scope = merchant ? { stripeAccount: merchant } : undefined;
  const session = row.session_id ? await stripe.checkout.sessions.retrieve(row.session_id, {}, scope) :
    await stripe.checkout.sessions.create(checkoutParameters(row, config.origin), { ...scope, idempotencyKey: `${operation}:${row.id}` });
  assertTestObject(session);
  if (!session.id.startsWith("cs_test_") || session.client_reference_id !== row.id ||
      session.metadata?.c2_attempt !== row.id || session.amount_total !== row.amount || session.currency !== row.currency) {
    throw new Error("Stripe returned a different sandbox Checkout Session.");
  }
  const bound = await db.query(`update stripe_sandbox.checkouts set session_id=coalesce(session_id,$2),
    status=case when status='creating' then 'open' else status end where id=$1 and (session_id is null or session_id=$2)`, [row.id, session.id]);
  if (!bound.rowCount) throw new Error("The Checkout attempt already belongs to another session.");
  if (session.status === "expired") {
    await db.query("update stripe_sandbox.checkouts set status='expired' where id=$1 and status in ('creating','open')", [row.id]);
  }
  if (session.status !== "open" || !session.url) throw new Error("Checkout is already closed. Refresh the booking for its status.");
  const url = new URL(session.url);
  if (url.origin !== "https://checkout.stripe.com" || url.username || url.password) throw new Error("Unexpected Checkout origin.");
  return url.href;
}

export async function ensureRecoveryCheckout(
  db: Client, stripe: Stripe, config: SandboxConfig, actor: string, booking: string, quote: string,
) {
  if (config.hosted) throw new Error("Legacy Checkout recovery is disabled in hosted staging.");
  if (await one(db, "select 1 from stripe_sandbox.payment_routes where booking_id=$1 and architecture='direct_v1'", [booking])) {
    throw new Error("Direct-charge recovery resumes the original Checkout attempt.");
  }
  const prepared = await one<{ id: string }>(db,
    "select stripe_sandbox.recover_confirmed_checkout($1,$2,$3) as id", [actor, booking, quote]);
  if (!prepared) throw new Error("The confirmed booking is not eligible for sandbox payment recovery.");
  return openPreparedCheckout(db, stripe, config, actor, prepared.id, "sandbox-recovery");
}
