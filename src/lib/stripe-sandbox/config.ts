import Stripe from "stripe";
import { z } from "zod";
import { runtimeEnv } from "../runtime-env.ts";

const definition = z.object({
  STRIPE_SANDBOX_SECRET_KEY: z.string().regex(/^(sk|rk)_test_[A-Za-z0-9]+$/),
  STRIPE_SANDBOX_WEBHOOK_SECRET: z.string().regex(/^whsec_[A-Za-z0-9]+$/),
  STRIPE_SANDBOX_PLATFORM_ACCOUNT: z.string().regex(/^acct_[A-Za-z0-9]+$/),
  STRIPE_SANDBOX_DATABASE_URL: z.url(),
  STRIPE_SANDBOX_DATABASE_CA: z.string().startsWith("-----BEGIN CERTIFICATE-----").optional(),
  STRIPE_SANDBOX_APP_ORIGIN: z.url(),
  STRIPE_SANDBOX_CONNECT_WEBHOOK_SECRET: z.literal("").or(z.string().regex(/^whsec_[A-Za-z0-9]+$/)).optional(),
  STRIPE_SANDBOX_DIRECT_ACCOUNT: z.literal("").or(z.string().regex(/^acct_[A-Za-z0-9]+$/)).optional(),
  STRIPE_SANDBOX_DIRECT_BUSINESS: z.literal("").or(z.uuid()).optional(),
  STRIPE_SANDBOX_INSTANT_DAILY_CAP_CENTS: z.string().regex(/^\d{1,9}$/).default("0").transform(Number),
});

export function sandboxConfig(env: Readonly<Record<string, string | undefined>> = process.env) {
  if (env.STRIPE_SANDBOX_ENABLED !== "true") return null;
  const deployment = runtimeEnv(env);
  const hosted = deployment.F1_DEPLOYMENT_ENV === "staging";
  if (!hosted && deployment.F1_DEPLOYMENT_ENV !== "local") throw new Error("Stripe sandbox is only available in local or explicit staging mode.");
  if (hosted && env.STRIPE_SANDBOX_HOSTED_ENABLED !== "true") throw new Error("Hosted Stripe sandbox mode requires explicit staging enablement.");
  const parsed = definition.safeParse(env);
  if (!parsed.success) throw new Error("Stripe sandbox configuration is incomplete or invalid.");
  const input = parsed.data;
  const database = new URL(input.STRIPE_SANDBOX_DATABASE_URL);
  const app = new URL(input.STRIPE_SANDBOX_APP_ORIGIN);
  const loopback = ["127.0.0.1", "[::1]"].includes(database.hostname);
  const hostedDatabase = database.hostname.endsWith(".pooler.supabase.com") || database.hostname.endsWith(".supabase.co");
  const ca = input.STRIPE_SANDBOX_DATABASE_CA ?? deployment.F1_NOTIFICATION_DATABASE_CA;
  const workerUsername = hosted
    ? /^beauty_sandbox_worker(?:_staging|_preview)?(?:\.[a-z0-9]+)?$/.test(database.username)
    : database.username === "beauty_sandbox_worker";
  if (database.protocol !== "postgresql:" || !workerUsername || !database.password || database.hash) {
    throw new Error("STRIPE_SANDBOX_DATABASE_URL must use the dedicated Postgres worker login.");
  }
  if (hosted && !hostedDatabase) {
    throw new Error("STRIPE_SANDBOX_DATABASE_URL must target Supabase in staging.");
  }
  if (!hosted && (!loopback || database.search)) {
    throw new Error("STRIPE_SANDBOX_DATABASE_URL must target a loopback address in local mode.");
  }
  if (hosted && (!ca || !["require", "verify-full"].includes(database.searchParams.get("sslmode") ?? ""))) {
    throw new Error("The hosted sandbox database requires a trusted CA and sslmode=require or verify-full.");
  }
  if (app.pathname !== "/" || app.username || app.password || app.search || app.hash ||
      (hosted ? app.protocol !== "https:" : (app.protocol !== "http:" || !["127.0.0.1", "[::1]"].includes(app.hostname)))) {
    throw new Error("STRIPE_SANDBOX_APP_ORIGIN must be an HTTPS origin in staging or an HTTP loopback origin in local mode.");
  }
  const directEnabled = env.STRIPE_SANDBOX_DIRECT_ENABLED === "true";
  const merchantSelfOnboarding = env.STRIPE_SANDBOX_MERCHANT_SELF_ONBOARDING === "true";
  const { STRIPE_SANDBOX_DIRECT_ACCOUNT: merchant, STRIPE_SANDBOX_DIRECT_BUSINESS: business,
    STRIPE_SANDBOX_CONNECT_WEBHOOK_SECRET: connectWebhookSecret } = input;
  if (directEnabled && (hosted || !merchant || !business || !connectWebhookSecret || merchant === input.STRIPE_SANDBOX_PLATFORM_ACCOUNT)) {
    throw new Error("Direct-charge sandbox requires local mode and a dedicated merchant, business and Connect webhook secret.");
  }
  if (merchantSelfOnboarding && (hosted || !connectWebhookSecret)) {
    throw new Error("Merchant sandbox onboarding requires local mode and a Connect webhook secret.");
  }
  return {
    direct: directEnabled && merchant && business ? { account: merchant, businesses: [business] } : null,
    legacySelfOnboarding: !hosted && env.STRIPE_SANDBOX_LEGACY_SELF_ONBOARDING === "true",
    merchantSelfOnboarding,
    connectWebhookSecret,
    key: input.STRIPE_SANDBOX_SECRET_KEY, webhookSecret: input.STRIPE_SANDBOX_WEBHOOK_SECRET,
    platform: input.STRIPE_SANDBOX_PLATFORM_ACCOUNT, database: database.href, databaseCa: ca ?? null, origin: app.origin,
    instantCap: input.STRIPE_SANDBOX_INSTANT_DAILY_CAP_CENTS,
  };
}

export function sandboxPublishableKey(env: Readonly<Record<string, string | undefined>> = process.env) {
  const key = env.STRIPE_SANDBOX_PUBLISHABLE_KEY;
  return key && /^pk_test_[A-Za-z0-9]+$/.test(key) ? key : null;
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
