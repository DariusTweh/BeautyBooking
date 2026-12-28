import { assertStagingSupabase } from "./runtime-env";

export function supabaseEnv() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("Configure the local Supabase URL and publishable key in .env.local.");
  if (process.env.VERCEL_ENV === "preview" && process.env.F1_DEPLOYMENT_ENV !== "staging") {
    throw new Error("Vercel Preview requires explicit staging configuration.");
  }
  if (process.env.F1_DEPLOYMENT_ENV === "staging") {
    if (process.env.VERCEL_ENV === "production") throw new Error("Staging configuration requires a Preview deployment.");
    assertStagingSupabase(url, process.env.FAVORED_STAGING_SUPABASE_REF);
  }
  return { url, key };
}
