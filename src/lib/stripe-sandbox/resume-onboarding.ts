import { getOwnBusiness } from "@/lib/session";
import { assertSandboxPlatform, sandboxConfig, stripeClient } from "./config";
import { createSandboxOnboardingLink } from "./connect";
import { createSandboxMerchantOnboarding } from "./merchant";
import { one, sandboxDb } from "./store";
import { merchantForOnboarding } from "./merchant-enrollment";

export async function resumeSandboxOnboarding(kind: "seller" | "merchant") {
  const business = await getOwnBusiness();
  const config = sandboxConfig();
  if (!config || !business || business.status === "suspended") throw new Error("Sandbox onboarding is unavailable.");

  const association = await sandboxDb(config, db => {
    if (kind === "merchant") return merchantForOnboarding(db, config, business.id);
    return one<{ account_id: string }>(db,
      "select account_id from stripe_sandbox.sellers where business_id=$1", [business.id]);
  });
  if (!association || association.account_id === config.platform) throw new Error("Missing connected account association.");

  const stripe = stripeClient(config);
  await assertSandboxPlatform(stripe, config);
  if (kind === "merchant") {
    const account = await stripe.v2.core.accounts.retrieve(association.account_id, {
      include: ["defaults","configuration.merchant"],
    });
    if (account.id !== association.account_id || account.livemode !== false || account.dashboard !== "full" ||
        account.defaults?.responsibilities?.fees_collector !== "stripe" ||
        account.defaults.responsibilities.losses_collector !== "stripe" ||
        account.configuration?.merchant?.applied !== true) throw new Error("The original sandbox merchant requires review.");
    return createSandboxMerchantOnboarding(stripe, association.account_id, config.origin);
  }
  return createSandboxOnboardingLink(stripe, association.account_id, config.origin);
}
