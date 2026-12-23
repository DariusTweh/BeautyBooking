import Stripe from "stripe";
import { z } from "zod";
import { runtimeEnv } from "../runtime-env.ts";

const definition = z.object({
  STRIPE_SANDBOX_SECRET_KEY: z.string().regex(/^(sk|rk)_test_[A-Za-z0-9]+$/),
  STRIPE_SANDBOX_WEBHOOK_SECRET: z.string().regex(/^whsec_[A-Za-z0-9]+$/),
  STRIPE_SANDBOX_PLATFORM_ACCOUNT: z.string().regex(/^acct_[A-Za-z0-9]+$/),
  STRIPE_SANDBOX_DATABASE_URL: z.url(),
  STRIPE_SANDBOX_APP_ORIGIN: z.url(),
  STRIPE_SANDBOX_INSTANT_DAILY_CAP_CENTS: z.string().regex(/^\d{1,9}$/).default("0").transform(Number),
});

export function sandboxConfig(env: Readonly<Record<string, string | undefined>> = process.env) {
  if (env.STRIPE_SANDBOX_ENABLED !== "true") return null;
  const deployment = runtimeEnv(env);
  if (deployment.F1_DEPLOYMENT_ENV === "production") {
    throw new Error("Stripe sandbox integration cannot be enabled in the F1 production environment.");
  }
  const parsed = definition.safeParse(env);
  if (!parsed.success) throw new Error("Stripe sandbox configuration is incomplete or invalid.");
  const input = parsed.data;
  const database = new URL(input.STRIPE_SANDBOX_DATABASE_URL);
  const app = new URL(input.STRIPE_SANDBOX_APP_ORIGIN);
  if (database.protocol !== "postgresql:" || database.username !== "beauty_sandbox_worker" ||
      !["127.0.0.1", "[::1]"].includes(database.hostname) || database.search || database.hash ||
      !["127.0.0.1", "[::1]"].includes(app.hostname) || app.protocol !== "http:" || app.pathname !== "/" ||
      app.username || app.password || app.search || app.hash) {
    throw new Error("C2 requires a dedicated loopback database login and app origin.");
  }
  return {
    key: input.STRIPE_SANDBOX_SECRET_KEY, webhookSecret: input.STRIPE_SANDBOX_WEBHOOK_SECRET,
    platform: input.STRIPE_SANDBOX_PLATFORM_ACCOUNT, database: database.href, origin: app.origin,
    instantCap: input.STRIPE_SANDBOX_INSTANT_DAILY_CAP_CENTS,
  };
}

export type SandboxConfig = NonNullable<ReturnType<typeof sandboxConfig>>;

export function stripeClient(config: SandboxConfig) {
  return new Stripe(config.key, { maxNetworkRetries: 1, timeout: 12000, telemetry: false });
}

export async function assertSandboxPlatform(stripe: Stripe, config: SandboxConfig) {
  const [identity, balance] = await Promise.all([stripe.accounts.retrieve(null), stripe.balance.retrieve()]);
  if (identity.id !== config.platform || balance.livemode !== false) {
    throw new Error("The Stripe key does not belong to the configured sandbox platform.");
  }
}

export function assertTestObject(object: { livemode: boolean }) {
  if (object.livemode !== false) throw new Error("A sandbox object was required.");
}
