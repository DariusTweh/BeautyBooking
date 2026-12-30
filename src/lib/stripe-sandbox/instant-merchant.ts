import type { Client } from "pg";
import type { SandboxConfig } from "./config.ts";
import { merchantForOnboarding } from "./merchant-enrollment.ts";
import { one } from "./store.ts";

export async function resolveInstantMerchant(db: Client, config: SandboxConfig, slug: string, service: string) {
  const account = config.hostedBusiness
    ? (await merchantForOnboarding(db, config, config.hostedBusiness))?.account_id
    : config.direct?.account;
  if (!account) return undefined;

  // The database checks that the selected service and the merchant belong to
  // the same published professional and that this service permits instant booking.
  const eligible = await one<{ terms: string | null }>(db,
    "select stripe_sandbox.instant_terms($1,$2,$3) as terms", [slug, service, account]);
  return eligible?.terms ? { account, terms: eligible.terms } : undefined;
}
