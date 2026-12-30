import "server-only";
import { assertSandboxPlatform, sandboxConfig, stripeClient } from "./config";
import { inspectSandboxMerchant } from "./merchant";
import { resolveInstantMerchant } from "./instant-merchant";
import { sandboxDb } from "./store";

export async function sandboxInstantTerms(slug: string, service: string, checkReady = false) {
  try {
    const config = sandboxConfig();
    if (!config) return undefined;
    const merchant = await sandboxDb(config, db => resolveInstantMerchant(db, config, slug, service));
    if (!merchant) return undefined;
    if (checkReady) {
      const stripe = stripeClient(config);
      await assertSandboxPlatform(stripe, config);
      if (!(await inspectSandboxMerchant(stripe, merchant.account)).ready) return undefined;
    }
    return merchant.terms;
  } catch {
    return undefined;
  }
}
