export function marketingReleaseStatus(enabled: string | undefined, env: Readonly<Record<string, string | undefined>> = process.env) {
  if (enabled === "true") return "live";
  if (env.VERCEL_ENV === "production" || env.F1_DEPLOYMENT_ENV === "production") return null;
  if (env.VERCEL_ENV === "preview" || env.NODE_ENV === "development") return "preview";
  return null;
}
