import type Stripe from "stripe";
import { assertTestObject, assertSandboxPlatform, type SandboxConfig } from "./config.ts";

export type ConnectedReadiness = {
  ready: boolean;
  reason: string;
  accountId: string;
  details: { chargesEnabled: boolean; payoutsEnabled: boolean; transfersActive: boolean; detailsSubmitted: boolean };
};

type V2Account = Stripe.V2.Core.Account;

function v2Readiness(account: V2Account, accountId: string): ConnectedReadiness {
  const recipient = account.configuration?.recipient;
  const transfers = recipient?.capabilities?.stripe_balance?.stripe_transfers?.status === "active";
  const payouts = recipient?.capabilities?.stripe_balance?.payouts?.status === "active";
  const dueRequirements = account.requirements?.entries?.some(
    (entry) => entry.minimum_deadline.status !== "eventually_due",
  ) ?? false;
  const ready = account.livemode === false && account.id === accountId && account.identity?.country === "US" &&
    account.defaults?.currency === "usd" && transfers && payouts && !dueRequirements;
  return {
    ready,
    reason: ready ? "Ready for Stripe sandbox payments and standard payouts." :
      "Stripe sandbox onboarding is incomplete or transfers/payouts remain restricted.",
    accountId,
    details: {
      chargesEnabled: false,
      payoutsEnabled: payouts,
      transfersActive: transfers,
      detailsSubmitted: !dueRequirements,
    },
  };
}

export async function inspectConnectedAccount(stripe: Stripe, config: SandboxConfig, accountId: string): Promise<ConnectedReadiness> {
  await assertSandboxPlatform(stripe, config);
  try {
    const account = await stripe.v2.core.accounts.retrieve(accountId, {
      include: ["configuration.recipient", "defaults", "identity", "requirements"],
    });
    return v2Readiness(account, accountId);
  } catch {
    // Existing v1 Express accounts remain valid during the incremental Connect
    // migration. Keep the v1 fallback for the already-approved sandbox account.
  }
  const [account, balance, settings] = await Promise.all([
    stripe.accounts.retrieve(accountId),
    stripe.balance.retrieve({}, { stripeAccount: accountId }),
    stripe.balanceSettings.retrieve({}, { stripeAccount: accountId }),
  ]);
  assertTestObject(balance);
  if (account.id !== accountId || accountId === config.platform) throw new Error("The connected sandbox account does not match the configured account.");
  const details = {
    chargesEnabled: account.charges_enabled === true,
    payoutsEnabled: account.payouts_enabled === true,
    transfersActive: account.capabilities?.transfers === "active",
    detailsSubmitted: account.details_submitted === true,
  };
  const ready = details.payoutsEnabled && details.transfersActive && account.country === "US" &&
    account.default_currency === "usd" && settings.payments?.payouts?.schedule?.interval === "manual";
  return {
    ready,
    reason: ready ? "Ready for Stripe sandbox payments and standard payouts." :
      "Stripe sandbox onboarding is incomplete or transfers/payouts remain restricted.",
    accountId,
    details,
  };
}

export async function createSandboxConnectedAccount(
  stripe: Stripe,
  config: SandboxConfig,
  input: { businessId: string; displayName: string; email: string },
) {
  await assertSandboxPlatform(stripe, config);
  const account = await stripe.v2.core.accounts.create({
    display_name: input.displayName,
    contact_email: input.email,
    dashboard: "express",
    identity: { country: "US" },
    defaults: {
      currency: "usd",
      responsibilities: { fees_collector: "application", losses_collector: "application" },
    },
    configuration: {
      recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } },
    },
    metadata: { beauty_business_id: input.businessId, beauty_environment: "sandbox" },
  });
  if (!account.id.startsWith("acct_") || account.livemode) throw new Error("Stripe did not return a sandbox connected account.");
  return account;
}

/** Reuses an account created by this app when the database write was interrupted. */
export async function findSandboxConnectedAccount(stripe: Stripe, config: SandboxConfig, businessId: string, email?: string) {
  await assertSandboxPlatform(stripe, config);
  try {
    for await (const account of stripe.v2.core.accounts.list({ limit: 20 })) {
      if (account.livemode === false && account.metadata?.beauty_business_id === businessId) return account.id;
    }
  } catch {
    // Fall back to the v1 list for accounts created before the v2 migration.
  }
  for await (const account of stripe.accounts.list({ limit: 100 })) {
    if (account.metadata?.beauty_business_id === businessId && (!email || account.email === email)) return account.id;
  }
}

export async function createSandboxOnboardingLink(stripe: Stripe, accountId: string, origin: string) {
  const refresh = new URL("/pro/settings/payments?connect=refresh", origin).href;
  const returned = new URL("/pro/settings/payments?connect=return", origin).href;
  try {
    const link = await stripe.v2.core.accountLinks.create({
      account: accountId,
      use_case: { type: "account_onboarding", account_onboarding: { refresh_url: refresh, return_url: returned } },
    });
    if (link.url) return link.url;
  } catch {
    // Existing v1 accounts use the legacy account-link resource below.
  }
  const link = await stripe.accountLinks.create({ account: accountId, refresh_url: refresh, return_url: returned, type: "account_onboarding" });
  if (!link.url) throw new Error("Stripe did not return an onboarding link.");
  return link.url;
}

export async function createSandboxDashboardLink(stripe: Stripe, accountId: string, origin: string) {
  const refresh = new URL("/pro/settings/payments?connect=dashboard-refresh", origin).href;
  try {
    const link = await stripe.v2.core.accountLinks.create({
      account: accountId,
      use_case: { type: "account_dashboard", account_dashboard: { refresh_url: refresh } },
    });
    if (link.url) return link.url;
  } catch {
    // Existing v1 Express accounts expose a login link instead.
  }
  const link = await stripe.accounts.createLoginLink(accountId);
  if (!link.url) throw new Error("Stripe did not return a dashboard link.");
  return link.url;
}

