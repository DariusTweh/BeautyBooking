import { z } from "zod";

const sender = z.string().trim().refine(value => {
  if (/[\r\n]/.test(value)) return false;
  const address = /^[^<>]+<([^<>]+)>$/.exec(value)?.[1] ?? value;
  return z.email().safeParse(address.trim()).success;
});

const definition = z.object({
  F1_DEPLOYMENT_ENV: z.enum(["local", "staging", "production"]).default("local"),
  NEXT_PUBLIC_APP_ORIGIN: z.url().default("http://127.0.0.1:3000/"),
  MARKETPLACE_DISCOVERY_ENABLED: z.enum(["true", "false"]).default("false"),
  LIVE_PAYMENTS_ENABLED: z.enum(["true", "false"]).default("false"),
  SMS_NOTIFICATIONS_ENABLED: z.enum(["true", "false"]).default("false"),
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
