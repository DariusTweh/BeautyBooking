import Stripe from "stripe";
import { z } from "zod";
import { assertStagingDatabase, runtimeEnv } from "../runtime-env.ts";

const definition = z.object({
  STRIPE_SANDBOX_SECRET_KEY: z.string().regex(/^(sk|rk)_test_[A-Za-z0-9]+$/),
  STRIPE_SANDBOX_WEBHOOK_SECRET: z.string().regex(/^whsec_[A-Za-z0-9]+$/),
  STRIPE_SANDBOX_PLATFORM_ACCOUNT: z.string().regex(/^acct_[A-Za-z0-9]+$/),
  STRIPE_SANDBOX_DATABASE_URL: z.url(),
  STRIPE_SANDBOX_DATABASE_CA: z.string().startsWith("-----BEGIN CERTIFICATE-----").optional(),
  STRIPE_SANDBOX_APP_ORIGIN: z.url(),
  STRIPE_SANDBOX_CONNECT_WEBHOOK_SECRET: z.literal("").or(z.string().regex(/^whsec_[A-Za-z0-9]+$/)).optional(),
  STRIPE_SANDBOX_DIRECT_ACCOUNT: z.literal("").or(z.string().regex(/^acct_[A-Za-z0-9]+$/)).optional(),
  FAVORED_HOSTED_SANDBOX_BUSINESS: z.uuid().optional(),
  STRIPE_SANDBOX_DIRECT_BUSINESS: z.literal("").or(z.uuid()).optional(),
  STRIPE_SANDBOX_INSTANT_DAILY_CAP_CENTS: z.string().regex(/^\d{1,9}$/).default("0").transform(Number),
});

export function sandboxConfig(env: Readonly<Record<string, string | undefined>> = process.env) {
  if (env.STRIPE_SANDBOX_ENABLED !== "true") return null;
  const productionSandbox = (env.VERCEL_ENV === "production" || !env.VERCEL_ENV) &&
    env.F1_DEPLOYMENT_ENV === "production" && env.FAVORED_HOSTED_SANDBOX_BUSINESS !== undefined;
  if (env.VERCEL_ENV === "production" && !productionSandbox) throw new Error("Stripe sandbox is disabled on Vercel Production.");
  const deployment = runtimeEnv(env);
  const hosted = productionSandbox || deployment.F1_DEPLOYMENT_ENV === "staging";
  if (productionSandbox && (deployment.F1_DEPLOYMENT_ENV !== "production" ||
      env.LIVE_PAYMENTS_ENABLED !== "false" || env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "") !== "https://yexvdwjftmwnykexmgda.supabase.co")) {
    throw new Error("Hosted Favored sandbox requires the pinned project and explicit live-payment shutdown.");
  }
  if (!hosted && deployment.F1_DEPLOYMENT_ENV !== "local") throw new Error("Stripe sandbox is only available in local or explicit staging mode.");
  if (hosted && env.STRIPE_SANDBOX_HOSTED_ENABLED !== "true") throw new Error("Hosted Stripe sandbox mode requires explicit staging enablement.");
  const parsed = definition.safeParse(env);
  if (!parsed.success) {
    const variables = [...new Set(parsed.error.issues.map(issue => String(issue.path[0])))];
    throw new Error(`Invalid Stripe sandbox configuration: ${variables.join(", ")}.`);
  }
  const input = parsed.data;
  const database = new URL(input.STRIPE_SANDBOX_DATABASE_URL);
  const app = new URL(input.STRIPE_SANDBOX_APP_ORIGIN);
  const loopback = ["127.0.0.1", "[::1]"].includes(database.hostname);
  const ca = input.STRIPE_SANDBOX_DATABASE_CA ?? deployment.F1_NOTIFICATION_DATABASE_CA;
  if (hosted) {
    if (!ca) throw new Error("The hosted sandbox database requires a trusted CA.");
    const project = productionSandbox ? "yexvdwjftmwnykexmgda" : deployment.FAVORED_STAGING_SUPABASE_REF!;
    if (productionSandbox) {
      // Normalize supported legacy URI spellings. The worker supplies its pinned CA
      // and enforces certificate verification independently of the connection string.
      if (database.protocol === "postgres:") database.protocol = "postgresql:";
      if (!database.port && database.hostname.endsWith(".pooler.supabase.com")) database.port = "5432";
      if (!database.pathname || database.pathname === "/") database.pathname = "/postgres";
      const tls = database.searchParams.get("sslmode");
      if (tls === "require" || tls === "verify-full") {
        database.search = "";
        database.searchParams.set("sslmode", "verify-full");
      }
    }
    try {
      assertStagingDatabase(database, project, "beauty_sandbox_worker");
    } catch {
      if (productionSandbox) {
        const worker = ["beauty_sandbox_worker", `beauty_sandbox_worker.${project}`].includes(database.username);
        const host = database.hostname === `db.${project}.supabase.co` ? "direct"
          : database.hostname.endsWith(".pooler.supabase.com") ? "pooler" : "other";
        throw new Error(`Invalid Favored sandbox worker URI (host: ${host}, worker: ${worker}, session port: ${!database.port || database.port === "5432"}, postgres database: ${database.pathname === "/postgres"}, TLS: ${database.searchParams.get("sslmode") === "verify-full"}).`);
      }
      throw new Error("Staging workers require dedicated logins on the pinned Supabase project over TLS.");
    }
  } else if (database.protocol !== "postgresql:" || database.username !== "beauty_sandbox_worker" ||
      !database.password || !loopback || database.search || database.hash) {
    throw new Error("The local sandbox requires a dedicated Postgres worker login on loopback.");
  }
  if (app.pathname !== "/" || app.username || app.password || app.search || app.hash ||
      (hosted ? app.protocol !== "https:" : (app.protocol !== "http:" || !["127.0.0.1", "[::1]"].includes(app.hostname)))) {
    throw new Error("STRIPE_SANDBOX_APP_ORIGIN must be an HTTPS origin in staging or an HTTP loopback origin in local mode.");
  }
  if (hosted && app.origin !== new URL(deployment.NEXT_PUBLIC_APP_ORIGIN).origin) {
    throw new Error("The hosted sandbox origin must match the staging app origin.");
  }
  if (productionSandbox && app.origin !== "https://beauty-booking-staging-beta.vercel.app") {
    throw new Error("Hosted Favored sandbox requires the deployed Favored origin.");
  }
  const directEnabled = env.STRIPE_SANDBOX_DIRECT_ENABLED === "true";
  const merchantSelfOnboarding = env.STRIPE_SANDBOX_MERCHANT_SELF_ONBOARDING === "true";
  const { STRIPE_SANDBOX_DIRECT_ACCOUNT: merchant, STRIPE_SANDBOX_DIRECT_BUSINESS: business,
    STRIPE_SANDBOX_CONNECT_WEBHOOK_SECRET: connectWebhookSecret } = input;
  if (directEnabled && (!merchant || !business || !connectWebhookSecret || merchant === input.STRIPE_SANDBOX_PLATFORM_ACCOUNT)) {
    throw new Error("Direct-charge sandbox requires a dedicated merchant, business and Connect webhook secret.");
  }
  if (merchantSelfOnboarding && ((hosted && !productionSandbox) || !connectWebhookSecret)) {
    throw new Error("Merchant sandbox onboarding requires local mode and a Connect webhook secret.");
  }
  if (productionSandbox && (directEnabled || !merchantSelfOnboarding || !connectWebhookSecret)) {
    throw new Error("Hosted Favored sandbox requires self-enrollment and a signed Connect destination.");
  }
  return {
    hosted,
    hostedBusiness: productionSandbox ? input.FAVORED_HOSTED_SANDBOX_BUSINESS : undefined,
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

export function canEnrollSandboxMerchant(config: SandboxConfig, businessId: string) {
  return config.merchantSelfOnboarding && (!config.hostedBusiness || config.hostedBusiness === businessId);
}
