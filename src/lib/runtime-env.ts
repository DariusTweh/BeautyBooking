import { z } from "zod";

const definition = z.object({
  F1_DEPLOYMENT_ENV: z.enum(["local", "staging", "production"]).default("local"),
  NEXT_PUBLIC_APP_ORIGIN: z.url().default("http://127.0.0.1:3000/"),
  MARKETPLACE_DISCOVERY_ENABLED: z.enum(["true", "false"]).default("false"),
  LIVE_PAYMENTS_ENABLED: z.enum(["true", "false"]).default("false"),
  SMS_NOTIFICATIONS_ENABLED: z.enum(["true", "false"]).default("false"),
  F1_CRON_SECRET: z.string().min(24).optional(),
  F1_NOTIFICATION_DATABASE_URL: z.string().min(1).optional(),
  RESEND_API_KEY: z.string().startsWith("re_").optional(),
  EMAIL_FROM: z.string().email().optional(),
  EMAIL_REPLY_TO: z.string().email().optional(),
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_MESSAGING_SERVICE_SID: z.string().optional(),
});

export type RuntimeEnv = z.infer<typeof definition>;

export function runtimeEnv(env: Readonly<Record<string, string | undefined>> = process.env): RuntimeEnv {
  const parsed = definition.safeParse(env);
  if (!parsed.success) throw new Error("Invalid deployment configuration. Check the F1 environment variables.");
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
  if (value.SMS_NOTIFICATIONS_ENABLED === "true" &&
      (!value.TWILIO_ACCOUNT_SID || !value.TWILIO_AUTH_TOKEN || !value.TWILIO_MESSAGING_SERVICE_SID)) {
    throw new Error("SMS is enabled without a complete Twilio configuration.");
  }
  return value;
}

export function isHostedDeployment(env: Readonly<Record<string, string | undefined>> = process.env) {
  return runtimeEnv(env).F1_DEPLOYMENT_ENV !== "local";
}
