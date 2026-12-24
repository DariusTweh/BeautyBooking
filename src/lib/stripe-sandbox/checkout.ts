import type Stripe from "stripe";
import type { Client } from "pg";
import { assertTestObject, type SandboxConfig } from "./config.ts";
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
    line_items: row.phase === "deposit" ? [
      ...(row.deposit ? [item("Sandbox appointment deposit", row.deposit)] : []),
      item("Sandbox booking protection fee", row.protection),
    ] : [item("Sandbox remaining service balance", row.amount)],
    client_reference_id: row.id,
    metadata: { c2_attempt: row.id },
    payment_intent_data: { metadata: { c2_attempt: row.id }, transfer_group: `sandbox_${row.booking_id}` },
    // A hosted Checkout Session has a 30-minute lower limit. The DB hold
    // remains authoritative and the worker expires stale Sessions explicitly.
    expires_at: Math.floor(row.consent_at.getTime() / 1000) + 31 * 60,
    success_url: `${base}?sandbox=review`,
    cancel_url: `${base}?sandbox=cancelled`,
    custom_text: { submit: { message: "Stripe sandbox. Use a test card. This does not move real money." } },
  };
}

export async function ensureCheckout(
  db: Client, stripe: Stripe, config: SandboxConfig, actor: string, booking: string, quote: string, installment: "deposit" | "balance",
) {
  const prepared = await one<{ id: string }>(
    db, "select stripe_sandbox.prepare_checkout($1,$2,$3,$4) as id", [actor, booking, quote, installment],
  );
  if (!prepared) throw new Error("The checkout could not be prepared.");
  const row = await one<CheckoutRow>(db, `${checkoutSelect} where c.id=$1 and s.customer_id=$2`, [prepared.id, actor]);
  if (!row || row.expires_at.getTime() <= Date.now()) throw new Error("The booking checkout deadline passed.");
  const session = row.session_id ? await stripe.checkout.sessions.retrieve(row.session_id) :
    await stripe.checkout.sessions.create(checkoutParameters(row, config.origin), { idempotencyKey: `sandbox-checkout:${row.id}` });
  assertTestObject(session);
  if (!session.id.startsWith("cs_test_") || session.client_reference_id !== row.id ||
      session.metadata?.c2_attempt !== row.id || session.amount_total !== row.amount || session.currency !== row.currency) {
    throw new Error("Stripe returned a different sandbox Checkout Session.");
  }
  await db.query(`update stripe_sandbox.checkouts set session_id=coalesce(session_id,$2),
    status=case when status='creating' then 'open' else status end where id=$1 and (session_id is null or session_id=$2)`, [row.id, session.id]);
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
  const prepared = await one<{ id: string }>(db,
    "select stripe_sandbox.recover_confirmed_checkout($1,$2,$3) as id", [actor, booking, quote]);
  if (!prepared) throw new Error("The confirmed booking is not eligible for sandbox payment recovery.");
  const row = await one<CheckoutRow>(db, `${checkoutSelect} where c.id=$1 and s.customer_id=$2`, [prepared.id, actor]);
  if (!row || row.expires_at.getTime() <= Date.now()) throw new Error("The recovery checkout deadline passed.");
  const session = row.session_id ? await stripe.checkout.sessions.retrieve(row.session_id) :
    await stripe.checkout.sessions.create(checkoutParameters(row, config.origin), { idempotencyKey: `sandbox-recovery:${row.id}` });
  assertTestObject(session);
  if (!session.id.startsWith("cs_test_") || session.client_reference_id !== row.id ||
      session.metadata?.c2_attempt !== row.id || session.amount_total !== row.amount || session.currency !== row.currency) {
    throw new Error("Stripe returned a different sandbox recovery Checkout Session.");
  }
  await db.query(`update stripe_sandbox.checkouts set session_id=coalesce(session_id,$2),
    status=case when status='creating' then 'open' else status end where id=$1 and (session_id is null or session_id=$2)`, [row.id, session.id]);
  if (session.status !== "open" || !session.url) throw new Error("The recovery Checkout is already closed. Refresh the booking.");
  const url = new URL(session.url);
  if (url.origin !== "https://checkout.stripe.com" || url.username || url.password) throw new Error("Unexpected Checkout origin.");
  return url.href;
}
