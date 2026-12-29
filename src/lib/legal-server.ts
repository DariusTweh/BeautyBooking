import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { legalConsent, legalVersions, type LegalScope } from "./legal";
import { publicClient } from "./supabase";

export async function readLegal(scope?: LegalScope) {
  try {
    const { data, error } = await publicClient().rpc("favored_legal_public", scope ? { scope } : {});
    return error ? null : legalVersions.safeParse(data).data ?? null;
  } catch {
    return null;
  }
}

export async function recordLegalConsent(
  client: SupabaseClient<Database>, scope: LegalScope, subject: string, form: FormData,
  place?: string, authority?: string,
) {
  const versions = legalConsent(form);
  if (!versions) return false;
  const { error } = await client.rpc("favored_legal_accept", { scope, subject, versions, place, authority });
  return !error;
}

export const legalConsentMessage = "Review and accept the current Favored agreements. Refresh this page if the agreements have changed.";
