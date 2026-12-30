import type Stripe from "stripe";
import type { Client } from "pg";
import { assertTestObject, type SandboxConfig } from "./config.ts";
import { hostedOnboardingUrl, onboardingCallbacks, outstandingVerification } from "./connect.ts";
import { merchantForOnboarding } from "./merchant-enrollment.ts";
import { one } from "./store.ts";

export async function directAccountForBooking(db: Client, config: SandboxConfig, booking: string, business: string) {
  const route = await one<{ merchant_account_id: string | null }>(db,
    "select merchant_account_id from stripe_sandbox.payment_routes where booking_id=$1 and business_id=$2",
    [booking, business]);
  if (route) return route.merchant_account_id;
  if (config.hostedBusiness) return (await merchantForOnboarding(db, config, business))?.account_id ?? null;
  if (!config.direct?.businesses.includes(business)) return null;
  const merchant = await one<{ account_id: string }>(db,
    "select account_id from stripe_sandbox.merchant_accounts where business_id=$1 and account_id=$2",
    [business, config.direct.account]);
  if (!merchant) throw new Error("The allowlisted sandbox business has no matching Stripe merchant.");
  return merchant.account_id;
}

export async function inspectSandboxMerchant(stripe: Stripe, accountId: string) {
  const [account, settings] = await Promise.all([
    stripe.v2.core.accounts.retrieve(accountId, {
      include: ["configuration.merchant", "defaults", "identity", "requirements"],
    }),
    stripe.balanceSettings.retrieve({}, { stripeAccount: accountId }),
  ]);
  assertTestObject(account);
  const merchant = account.configuration?.merchant;
  const responsibilities = account.defaults?.responsibilities;
  const schedule = settings.payments?.payouts?.schedule?.interval;
  const compatible = account.id === accountId && account.dashboard === "full" && account.identity?.country === "US" &&
    account.defaults?.currency === "usd" && responsibilities?.fees_collector === "stripe" &&
    responsibilities.losses_collector === "stripe" && merchant?.applied === true;
  const ready = compatible &&
    merchant.capabilities?.card_payments?.status === "active" &&
    merchant.capabilities.stripe_balance?.payouts?.status === "active" && schedule === "daily";
  return {
    ready,
    compatible,
    schedule: schedule ?? null,
    requirements: outstandingVerification(account),
    cardPayments: merchant?.capabilities?.card_payments?.status,
    payouts: merchant?.capabilities?.stripe_balance?.payouts?.status,
  };
}

export async function createSandboxMerchantOnboarding(stripe: Stripe, account: string, origin: string) {
  const link = await stripe.v2.core.accountLinks.create({
    account,
    use_case: {
      type: "account_onboarding",
      account_onboarding: onboardingCallbacks(origin, "merchant"),
    },
  });
  return hostedOnboardingUrl(link.url);
}
