import type Stripe from "stripe";
import { assertTestObject, assertSandboxPlatform, type SandboxConfig } from "./config.ts";

export type ConnectedReadiness = {
  ready: boolean;
  reason: string;
  accountId: string;
  details: { chargesEnabled: boolean; payoutsEnabled: boolean; transfersActive: boolean; detailsSubmitted: boolean };
};

export async function inspectConnectedAccount(stripe: Stripe, config: SandboxConfig, accountId: string): Promise<ConnectedReadiness> {
  await assertSandboxPlatform(stripe, config);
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

