import type { SupabaseClient } from "@supabase/supabase-js";
import { runtimeEnv } from "@/lib/runtime-env";
import type { Database } from "@/lib/database.types";

export function paymentCollectionSuspended() {
  return runtimeEnv().F2_PAYMENT_COLLECTION_SUSPENDED === "true";
}

export async function enforcePilotBooking(client: SupabaseClient<Database>, pageSlug: string, privateLink: boolean) {
  const env = runtimeEnv();
  if (env.F2_PILOT_ENABLED !== "true") return { ok: true as const };
  if (env.F2_PILOT_INVITE_ONLY === "true" && !privateLink) {
    return { ok: false as const, message: "This staging pilot accepts invitation-only bookings." };
  }
  const regions = env.F2_PILOT_REGIONS.split(",").map(value => value.trim().toUpperCase()).filter(Boolean);
  const { data, error } = await client.rpc("pilot_booking_status", {
    wanted_slug: pageSlug, cap: env.F2_PILOT_BOOKING_CAP, regions,
  });
  const status = data && typeof data === "object" && !Array.isArray(data) ? data as { allowedRegion?: boolean; withinCap?: boolean } : null;
  if (error || !status?.allowedRegion) return { ok: false as const, message: "This pilot is limited to approved Iowa and Minnesota businesses." };
  if (!status.withinCap) return { ok: false as const, message: "The staging pilot is at its enrollment cap." };
  return { ok: true as const };
}
