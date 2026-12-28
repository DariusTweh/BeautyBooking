import "server-only";
import { assertSandboxPlatform, sandboxConfig, stripeClient } from "./config";
import { inspectSandboxMerchant } from "./merchant";
import { one,sandboxDb } from "./store";

export async function sandboxInstantTerms(slug: string, service: string, checkReady = false) {
  try {
    const config = sandboxConfig();
    const merchant = config?.direct?.account;
    if (!config || !merchant) return undefined;
    const terms = await sandboxDb(config,async db=>(await one<{terms:string|null}>(db,
      "select stripe_sandbox.instant_terms($1,$2,$3) as terms",[slug,service,merchant]))?.terms ?? undefined);
    if (terms && checkReady) {
      const stripe = stripeClient(config);
      await assertSandboxPlatform(stripe,config);
      if (!(await inspectSandboxMerchant(stripe,merchant)).ready) return undefined;
    }
    return terms;
  } catch {
    return undefined;
  }
}
