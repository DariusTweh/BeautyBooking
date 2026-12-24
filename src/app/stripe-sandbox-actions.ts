"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "@/lib/action-state";
import { getOwnBusiness, requireIdentity } from "@/lib/session";
import { rowId } from "@/lib/validation";
import { assertSandboxPlatform, sandboxConfig, stripeClient } from "@/lib/stripe-sandbox/config";
import { inspectConnectedAccount } from "@/lib/stripe-sandbox/connect";
import { ensureCheckout } from "@/lib/stripe-sandbox/checkout";
import { acceptInstant, quoteInstant } from "@/lib/stripe-sandbox/payouts";
import { one, sandboxDb } from "@/lib/stripe-sandbox/store";
import { paymentCollectionSuspended } from "@/lib/pilot";

export async function openSandboxCheckout(booking: string, quote: string, phase: string, _: ActionState, form: FormData): Promise<ActionState> {
  const { userId } = await requireIdentity();
  if (paymentCollectionSuspended()) return { message: "Payment collection is temporarily suspended by support." };
  const installment = z.enum(["deposit","balance"]).safeParse(phase);
  if (!rowId.safeParse(booking).success || !rowId.safeParse(quote).success || !installment.success || form.get("sandbox-consent") !== "on") {
    return { message: "Confirm the sandbox amount and terms before opening checkout." };
  }
  let destination: string;
  try {
    const config = sandboxConfig();
    if (!config) return { message: "Stripe sandbox checkout is unavailable." };
    const stripe = stripeClient(config);
    await assertSandboxPlatform(stripe, config);
    destination = await sandboxDb(config, async (db) => {
      const view = await one<{ account_id: string }>(db, `select s.account_id from stripe_sandbox.sellers s
        join stripe_sandbox.checkout_context($1,$2) b on b.business_id=s.business_id
        where s.active and s.paused_reason is null and not trust_ops.financial_hold($1)`, [booking,userId]);
      if (!view) throw new Error("The appointment is not ready for sandbox checkout.");
      const [account,balance] = await Promise.all([
        stripe.accounts.retrieve(view.account_id), stripe.balance.retrieve({}, { stripeAccount: view.account_id }),
      ]);
      if (balance.livemode !== false || account.id !== view.account_id || !account.payouts_enabled || account.capabilities?.transfers !== "active") {
        throw new Error("Stripe has restricted the test account.");
      }
      return ensureCheckout(db, stripe, config, userId, booking, quote, installment.data);
    });
  } catch {
    return { message: "Sandbox checkout couldn't open. Check the booking hold or refresh to see the latest status." };
  }
  redirect(destination);
}

export async function requestInstantQuote() {
  const business = await getOwnBusiness();
  let id: string;
  try {
    const config = sandboxConfig();
    if (!config || !business || business.status === "suspended") throw new Error();
    const stripe = stripeClient(config);
    await assertSandboxPlatform(stripe, config);
    id = (await sandboxDb(config, (db) => quoteInstant(db, stripe, config, business.id))).id;
  } catch {
    redirect("/pro/earnings?notice=unavailable");
  }
  redirect(`/pro/earnings?cashout=${id}`);
}

export async function approveInstantQuote(quote: string, form: FormData) {
  const business = await getOwnBusiness();
  try {
    const config = sandboxConfig();
    if (!config || !business || business.status === "suspended" || !rowId.safeParse(quote).success || form.get("cashout-consent") !== "on") {
      throw new Error();
    }
    const stripe = stripeClient(config);
    await assertSandboxPlatform(stripe, config);
    await sandboxDb(config, (db) => acceptInstant(db, stripe, config, business.id, quote));
  } catch {
    redirect("/pro/earnings?notice=unavailable");
  }
  redirect("/pro/earnings?notice=queued");
}

export async function startSandboxConnect(form: FormData) {
  const { client } = await requireIdentity();
  const account = z.string().regex(/^acct_[A-Za-z0-9]+$/).safeParse(form.get("account-id"));
  if (!account.success) redirect("/pro/earnings?connect=invalid");
  let destination: string;
  try {
    const config = sandboxConfig();
    if (!config) throw new Error();
    const stripe = stripeClient(config);
    const readiness = await inspectConnectedAccount(stripe, config, account.data);
    if (readiness.ready) {
      const result = await client.rpc("stripe_sandbox_set_seller_status", { wanted_account: account.data, ready: true, reason: readiness.reason });
      if (result.error) throw result.error;
      destination = "/pro/earnings?connect=ready";
    } else {
      const result = await client.rpc("stripe_sandbox_register_seller", { wanted_account: account.data });
      if (result.error || result.data !== true) throw result.error ?? new Error("The sandbox seller could not be linked.");
      const refresh = new URL("/pro/earnings?connect=refresh", config.origin).href;
      const returned = new URL("/pro/earnings?connect=return", config.origin).href;
      const link = await stripe.accountLinks.create({ account: account.data, refresh_url: refresh, return_url: returned, type: "account_onboarding" });
      if (!link.url) throw new Error("The onboarding link was invalid.");
      destination = link.url;
    }
  } catch {
    redirect("/pro/earnings?connect=unavailable");
  }
  redirect(destination!);
}

export async function refreshSandboxConnect() {
  const { client } = await requireIdentity();
  let destination: string;
  try {
    const config = sandboxConfig();
    const business = await getOwnBusiness();
    if (!config || !business) throw new Error();
    const seller = await sandboxDb(config, db => one<{ account_id: string }>(db,
      "select account_id from stripe_sandbox.sellers where business_id=$1", [business.id]));
    if (!seller) throw new Error();
    const readiness = await inspectConnectedAccount(stripeClient(config), config, seller.account_id);
    const result = await client.rpc("stripe_sandbox_set_seller_status", {
      wanted_account: seller.account_id, ready: readiness.ready, reason: readiness.reason,
    });
    if (result.error) throw result.error;
    destination = `/pro/earnings?connect=${readiness.ready ? "ready" : "restricted"}`;
  } catch {
    redirect("/pro/earnings?connect=unavailable");
  }
  redirect(destination!);
}
