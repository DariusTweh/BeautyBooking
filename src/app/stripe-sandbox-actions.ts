"use server";

import { balanceMethod } from "@/lib/appointment-invoice";

import { legalConsentMessage, recordLegalConsent } from "@/lib/legal-server";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "@/lib/action-state";
import { getOwnBusiness, requireIdentity } from "@/lib/session";
import { rowId } from "@/lib/validation";
import { assertSandboxPlatform, sandboxConfig, stripeClient } from "@/lib/stripe-sandbox/config";
import { createSandboxConnectedAccount, createSandboxDashboardLink, createSandboxOnboardingLink, findSandboxConnectedAccount, inspectConnectedAccount } from "@/lib/stripe-sandbox/connect";
import { directAccountForBooking, inspectSandboxMerchant } from "@/lib/stripe-sandbox/merchant";
import { enrollSandboxMerchant, merchantForOnboarding } from "@/lib/stripe-sandbox/merchant-enrollment";
import { resumeSandboxOnboarding } from "@/lib/stripe-sandbox/resume-onboarding";
import { ensureCheckout, ensureRecoveryCheckout } from "@/lib/stripe-sandbox/checkout";
import { acceptInstant, quoteInstant } from "@/lib/stripe-sandbox/payouts";
import { one, sandboxDb } from "@/lib/stripe-sandbox/store";
import { paymentCollectionSuspended } from "@/lib/pilot";

export async function openSandboxCheckout(booking: string, quote: string, phase: string, _: ActionState, form: FormData): Promise<ActionState> {
  const { client, userId } = await requireIdentity();
  if (paymentCollectionSuspended()) return { message: "Payment collection is temporarily suspended by support." };
  if (form.has("reward") || form.has("reward_method")) return { message: "Reward redemption is unavailable." };
  const installment = z.enum(["deposit","balance"]).safeParse(phase);
  const methods = form.getAll("balance-method");
  if (methods.length>6 || !methods.every(method=>balanceMethod.safeParse(method).success)) {
    return { message: "Review the accepted balance methods before paying." };
  }
  const rawRevision = form.get("invoice-revision");
  const invoiceRevision = typeof rawRevision === "string" && /^[a-f0-9]{32}$/.test(rawRevision) ? rawRevision : undefined;
  if (!rowId.safeParse(booking).success || !rowId.safeParse(quote).success || !installment.success || form.get("sandbox-consent") !== "on") {
    return { message: "Confirm the sandbox amount and terms before opening checkout." };
  }
  if (!await recordLegalConsent(client, "individual-payment", booking, form)) return { message: legalConsentMessage };
  let destination: string;
  try {
    const config = sandboxConfig();
    if (!config) return { message: "Stripe sandbox checkout is unavailable." };
    const stripe = stripeClient(config);
    await assertSandboxPlatform(stripe, config);
    destination = await sandboxDb(config, async (db) => {
      const view = await one<{ business_id: string; account_id: string | null }>(db, `select b.business_id,s.account_id
        from stripe_sandbox.checkout_context($1,$2) b
        left join stripe_sandbox.sellers s on s.business_id=b.business_id and s.active and s.paused_reason is null
        where not trust_ops.financial_hold($1)`, [booking,userId]);
      if (!view) throw new Error("The appointment is not ready for sandbox checkout.");
      const merchant = await directAccountForBooking(db, config, booking, view.business_id);
      if (merchant) return ensureCheckout(db, stripe, config, userId, booking, quote, installment.data, invoiceRevision, methods.length ? methods.map(String) : undefined);
      if (!view.account_id) throw new Error("No legacy sandbox seller is configured.");
      const [account,balance] = await Promise.all([
        stripe.accounts.retrieve(view.account_id), stripe.balance.retrieve({}, { stripeAccount: view.account_id }),
      ]);
      if (balance.livemode !== false || account.id !== view.account_id || !account.payouts_enabled || account.capabilities?.transfers !== "active") {
        throw new Error("Stripe has restricted the test account.");
      }
      return ensureCheckout(db, stripe, config, userId, booking, quote, installment.data, invoiceRevision, methods.length ? methods.map(String) : undefined);
    });
  } catch {
    return { message: "Sandbox checkout couldn't open. Check the booking hold or refresh to see the latest status." };
  }
  redirect(destination);
}

export async function openSandboxRecoveryCheckout(booking: string, quote: string, _: ActionState, form: FormData): Promise<ActionState> {
  const { client, userId } = await requireIdentity();
  if (paymentCollectionSuspended()) return { message: "Payment collection is temporarily suspended by support." };
  if (!rowId.safeParse(booking).success || !rowId.safeParse(quote).success || form.get("sandbox-consent") !== "on") {
    return { message: "Confirm the sandbox recovery amount and terms before opening checkout." };
  }
  if (!await recordLegalConsent(client, "individual-payment", booking, form)) return { message: legalConsentMessage };
  let destination: string;
  try {
    const config = sandboxConfig();
    if (!config) return { message: "Stripe sandbox checkout is unavailable." };
    const stripe = stripeClient(config);
    await assertSandboxPlatform(stripe, config);
    destination = await sandboxDb(config, db => ensureRecoveryCheckout(db, stripe, config, userId, booking, quote));
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
    console.error("[sandbox-recovery-checkout]", typeof code === "string" && /^[a-z0-9_]{1,90}$/i.test(code) ? code : "checkout failed");
    return { message: "Recovery Checkout could not open. Refresh the booking and try again." };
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

async function upsertSeller(config: NonNullable<ReturnType<typeof sandboxConfig>>, businessId: string, accountId: string, active: boolean, reason: string) {
  await sandboxDb(config, async (db) => {
    await db.query("begin");
    try {
      await db.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`seller:${businessId}`]);
      const existing = await one<{ account_id: string }>(db, "select account_id from stripe_sandbox.sellers where business_id=$1 for update", [businessId]);
      if (existing && existing.account_id !== accountId) throw new Error("A different verified Stripe sandbox account is already associated with this business.");
      if (existing) {
        await db.query("update stripe_sandbox.sellers set active=$2,paused_reason=$3 where business_id=$1", [businessId, active, active ? null : reason]);
      } else {
        await db.query(`insert into stripe_sandbox.sellers(business_id,account_id,active,standard_after,paused_reason)
          values($1,$2,$3,clock_timestamp(),$4)`, [businessId, accountId, active, active ? null : reason]);
      }
      await db.query("commit");
    } catch (error) {
      await db.query("rollback");
      throw error;
    }
  });
}

async function ensureLegacySellerForOwner() {
  const { email } = await requireIdentity();
  const business = await getOwnBusiness();
  const config = sandboxConfig();
  if (!business || !config || business.status === "suspended") throw new Error("Stripe sandbox onboarding is unavailable.");
  if (config.merchantSelfOnboarding || config.direct?.businesses.includes(business.id)) {
    throw new Error("This business must reuse its Stripe-managed sandbox merchant.");
  }
  const existing = await sandboxDb(config, db => one<{ account_id: string }>(db,
    "select account_id from stripe_sandbox.sellers where business_id=$1", [business.id]));
  if (!existing && !config.legacySelfOnboarding) throw new Error("Legacy Stripe account creation is disabled.");
  const stripe = stripeClient(config);
  await assertSandboxPlatform(stripe, config);
  if (existing) return { business, config, stripe, accountId: existing.account_id };
  const recovered = await findSandboxConnectedAccount(stripe, config, business.id, typeof email === "string" ? email : undefined);
  if (recovered) return { business, config, stripe, accountId: recovered };
  if (typeof email !== "string" || !email) throw new Error("A contact email is required for Stripe sandbox onboarding.");
  const created = await createSandboxConnectedAccount(stripe, config, {
    businessId: business.id, displayName: business.name, email,
  });
  await upsertSeller(config, business.id, created.id, false, "Complete Stripe sandbox onboarding, then refresh readiness.");
  return { business, config, stripe, accountId: created.id };
}

export async function startSandboxConnect(form: FormData) {
  void form;
  let destination: string;
  try {
    const { business, config, stripe, accountId } = await ensureLegacySellerForOwner();
    const readiness = await inspectConnectedAccount(stripe, config, accountId);
    // Register first even when Stripe says the account is already ready. This
    // is the recovery path for the previously skipped ready-account branch.
    await upsertSeller(config, business.id, accountId, readiness.ready, readiness.reason);
    if (readiness.ready) {
      destination = "/pro/settings/payments?connect=ready";
    } else {
      destination = await createSandboxOnboardingLink(stripe, accountId, config.origin);
    }
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
    console.error("[sandbox-connect-start]", typeof code === "string" && /^[a-z0-9_]{1,90}$/i.test(code) ? code : "onboarding failed");
    redirect("/pro/settings/payments?connect=unavailable");
  }
  redirect(destination!);
}

export async function refreshSandboxConnect() {
  let destination: string;
  try {
    const config = sandboxConfig();
    const business = await getOwnBusiness();
    if (!config || !business) throw new Error();
    const seller = await sandboxDb(config, db => one<{ account_id: string }>(db,
      "select account_id from stripe_sandbox.sellers where business_id=$1", [business.id]));
    if (!seller) throw new Error();
    const readiness = await inspectConnectedAccount(stripeClient(config), config, seller.account_id);
    await upsertSeller(config, business.id, seller.account_id, readiness.ready, readiness.reason);
    destination = `/pro/settings/payments?connect=${readiness.ready ? "ready" : "restricted"}`;
  } catch {
    redirect("/pro/settings/payments?connect=unavailable");
  }
  redirect(destination!);
}

export async function openSandboxDashboard() {
  let destination: string;
  try {
    const business = await getOwnBusiness();
    const config = sandboxConfig();
    if (!business || !config) throw new Error();
    const seller = await sandboxDb(config, db => one<{ account_id: string; active: boolean; paused_reason: string | null }>(db,
      "select account_id,active,paused_reason from stripe_sandbox.sellers where business_id=$1", [business.id]));
    if (!seller || !seller.active || seller.paused_reason) throw new Error("Complete sandbox onboarding before opening the Express dashboard.");
    const stripe = stripeClient(config);
    const readiness = await inspectConnectedAccount(stripe, config, seller.account_id);
    if (!readiness.ready) throw new Error("Stripe has not marked this account ready for dashboard access.");
    destination = await createSandboxDashboardLink(stripe, seller.account_id, config.origin);
  } catch {
    redirect("/pro/settings/payments?connect=dashboard-unavailable");
  }
  redirect(destination!);
}

export async function continueSandboxStripeSetup(kind: "seller" | "merchant") {
  await requireIdentity();
  if (kind !== "seller" && kind !== "merchant") redirect("/pro/settings/payments?connect=unavailable");
  let destination: string;
  try {
    destination = await resumeSandboxOnboarding(kind);
  } catch {
    redirect("/pro/settings/payments?connect=unavailable");
  }
  redirect(destination);
}

export async function startSandboxMerchantSetup() {
  const business = await getOwnBusiness();
  let destination: string;
  try {
    const config = sandboxConfig();
    if (!config?.merchantSelfOnboarding || !business || business.status === "suspended") throw new Error();
    const stripe = stripeClient(config);
    await assertSandboxPlatform(stripe,config);
    await sandboxDb(config, db => enrollSandboxMerchant(db,stripe,config,business.id));
    destination = await resumeSandboxOnboarding("merchant");
  } catch {
    redirect("/pro/settings/payments?connect=unavailable");
  }
  redirect(destination);
}

export async function setSandboxMerchantDailyPayouts() {
  const business = await getOwnBusiness();
  try {
    const config = sandboxConfig();
    if (!config || !business || business.status === "suspended") throw new Error();
    const link = await sandboxDb(config, db => merchantForOnboarding(db,config,business.id));
    if (!link || link.account_id === config.platform) throw new Error();
    const stripe = stripeClient(config);
    await assertSandboxPlatform(stripe,config);
    const status = await inspectSandboxMerchant(stripe,link.account_id);
    if (!status.compatible || status.payouts !== "active") throw new Error();
    if (status.schedule !== "daily") await stripe.balanceSettings.update({payments:{payouts:{schedule:{interval:"daily"}}}},
      {stripeAccount:link.account_id});
  } catch {
    redirect("/pro/settings/payments?connect=unavailable");
  }
  redirect("/pro/settings/payments?connect=return");
}
