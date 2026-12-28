import { z } from "zod";

const sender = z.string().trim().refine(value => {
  if (/[\r\n]/.test(value)) return false;
  const address = /^[^<>]+<([^<>]+)>$/.exec(value)?.[1] ?? value;
  return z.email().safeParse(address.trim()).success;
});

const definition = z.object({
  F1_DEPLOYMENT_ENV: z.enum(["local", "staging", "production"]).default("local"),
  FAVORED_STAGING_SUPABASE_REF: z.string().regex(/^[a-z0-9]{20}$/).optional(),
  FAVORED_STAGING_NOTIFICATION_INBOX: z.string().trim().pipe(z.email()).optional(),
  NEXT_PUBLIC_APP_ORIGIN: z.url().default("http://127.0.0.1:3000/"),
  MARKETPLACE_DISCOVERY_ENABLED: z.enum(["true", "false"]).default("false"),
  LIVE_PAYMENTS_ENABLED: z.enum(["true", "false"]).default("false"),
  SMS_NOTIFICATIONS_ENABLED: z.enum(["true", "false"]).default("false"),
  FAVORED_NOTIFICATION_DISPATCH_PAUSED: z.enum(["true", "false"]).default("false"),
  F1_CRON_SECRET: z.string().min(24).optional(),
  F1_NOTIFICATION_DATABASE_URL: z.string().min(1).optional(),
  F1_NOTIFICATION_DATABASE_CA: z.string().startsWith("-----BEGIN CERTIFICATE-----").optional(),
  STRIPE_WORKER_CRON_SECRET: z.string().min(24).optional(),
  STRIPE_SANDBOX_HOSTED_ENABLED: z.enum(["true", "false"]).default("false"),
  STRIPE_SANDBOX_DATABASE_CA: z.string().startsWith("-----BEGIN CERTIFICATE-----").optional(),
  RESEND_API_KEY: z.string().startsWith("re_").optional(),
  EMAIL_FROM: sender.optional(),
  EMAIL_REPLY_TO: z.string().email().optional(),
  UPSTASH_REDIS_REST_URL: z.url().optional(),
  UPSTASH_REDIS_REST_TOKEN: z.string().min(1).optional(),
  F2_ERROR_INGEST_URL: z.url().optional(),
  F2_ERROR_INGEST_TOKEN: z.string().min(1).optional(),
  RESEND_WEBHOOK_SECRET: z.string().min(1).optional(),
  F2_PILOT_ENABLED: z.enum(["true", "false"]).default("false"),
  F2_PILOT_INVITE_ONLY: z.enum(["true", "false"]).default("true"),
  F2_PILOT_REGIONS: z.string().default("IA,MN"),
  F2_PILOT_BOOKING_CAP: z.coerce.number().int().min(1).max(10000).default(100),
  F2_PAYMENT_COLLECTION_SUSPENDED: z.enum(["true", "false"]).default("false"),
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_MESSAGING_SERVICE_SID: z.string().optional(),
});

export type RuntimeEnv = z.infer<typeof definition>;

// This project backs the live Favored workspace.
const productionSupabaseRef = "yexvdwjftmwnykexmgda";

export function assertStagingSupabase(url: string | undefined, ref: string | undefined) {
  if (!ref || ref === productionSupabaseRef ||
      ![`https://${ref}.supabase.co`, `https://${ref}.supabase.co/`].includes(url ?? "")) {
    throw new Error("Staging requires its own pinned Supabase project.");
  }
}

export function assertStagingDatabase(url: URL, ref: string, role: string) {
  const pooler = /^[a-z0-9-]+\.pooler\.supabase\.com$/.test(url.hostname)
    && url.username === `${role}.${ref}` && url.port === "5432";
  const direct = url.hostname === `db.${ref}.supabase.co` && url.username === role
    && (!url.port || url.port === "5432");
  const tls = [...url.searchParams.entries()];
  if (url.protocol !== "postgresql:" || !(pooler || direct) || !url.password ||
      url.hash || url.pathname !== "/postgres" || tls.length !== 1 ||
      tls[0][0] !== "sslmode" || !["require", "verify-full"].includes(tls[0][1])) {
    throw new Error("Staging workers require dedicated logins on the pinned Supabase project over TLS.");
  }
}

export function runtimeEnv(env: Readonly<Record<string, string | undefined>> = process.env): RuntimeEnv {
  const parsed = definition.safeParse(env);
  if (!parsed.success) {
    const variables = [...new Set(parsed.error.issues.map(issue => String(issue.path[0])))];
    throw new Error(`Invalid deployment configuration: ${variables.join(", ")}.`);
  }
  const value = parsed.data;
  if (value.LIVE_PAYMENTS_ENABLED === "true") {
    throw new Error("Live payment collection is disabled during Pass F1.");
  }
  if (value.MARKETPLACE_DISCOVERY_ENABLED === "true") {
    throw new Error("Marketplace discovery is disabled during Pass F1.");
  }
  if (value.F1_DEPLOYMENT_ENV !== "local") {
    const origin = new URL(value.NEXT_PUBLIC_APP_ORIGIN);
    if (origin.protocol !== "https:") throw new Error("Staging and production require an HTTPS app origin.");
  }
  if (env.VERCEL_ENV === "preview" && value.F1_DEPLOYMENT_ENV !== "staging") {
    throw new Error("Vercel Preview requires explicit staging configuration.");
  }
  if (value.F1_DEPLOYMENT_ENV === "staging") {
    if (env.VERCEL_ENV === "production") throw new Error("Staging configuration requires a Preview deployment.");
    assertStagingSupabase(env.NEXT_PUBLIC_SUPABASE_URL, value.FAVORED_STAGING_SUPABASE_REF);
    if (value.SMS_NOTIFICATIONS_ENABLED === "true") throw new Error("Staging SMS delivery is disabled.");
    if (value.F1_NOTIFICATION_DATABASE_URL) {
      assertStagingDatabase(new URL(value.F1_NOTIFICATION_DATABASE_URL), value.FAVORED_STAGING_SUPABASE_REF!, "beauty_notification_worker");
    }
  }
  if (value.F1_DEPLOYMENT_ENV !== "local" && value.F1_NOTIFICATION_DATABASE_URL && !value.F1_NOTIFICATION_DATABASE_CA) {
    throw new Error("Hosted notification database connections require F1_NOTIFICATION_DATABASE_CA.");
  }
  if (value.SMS_NOTIFICATIONS_ENABLED === "true" &&
      (!value.TWILIO_ACCOUNT_SID || !value.TWILIO_AUTH_TOKEN || !value.TWILIO_MESSAGING_SERVICE_SID)) {
    throw new Error("SMS is enabled without a complete Twilio configuration.");
  }
  return value;
}

export function isHostedDeployment(env: Readonly<Record<string, string | undefined>> = process.env) {
  return runtimeEnv(env).F1_DEPLOYMENT_ENV !== "local";
}
