"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/lib/action-state";
import { bookingDate } from "@/lib/booking-validation";
import { requireIdentity } from "@/lib/session";
import { rowId } from "@/lib/validation";

function minutes(value: FormDataEntryValue | null, fallback: number) {
  if (value === null || value === "") return fallback;
  if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return -1;
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}

export async function updateWaitlist(service: string, command: "save" | "pause" | "resume" | "leave",
  extras: string[], _: ActionState, form: FormData): Promise<ActionState> {
  if (!rowId.safeParse(service).success || extras.length > 12 || extras.some(option => !rowId.safeParse(option).success)) {
    return { message: "Choose a service and valid options." };
  }
  const { client } = await requireIdentity();
  const args = { wanted_service: service, command };
  if (command === "save") {
    const from = bookingDate.safeParse(form.get("from"));
    const to = bookingDate.safeParse(form.get("to"));
    const fromMinute = minutes(form.get("after"), 0);
    const toMinute = minutes(form.get("before"), 1440);
    if (!from.success || !to.success || from.data > to.data || fromMinute < 0 || fromMinute >= toMinute) {
      return { message: "Choose a valid date range and time window." };
    }
    const { error } = await client.rpc("favored_waitlist_update", {
      ...args, extras, from_date: from.data, to_date: to.data, from_minute: fromMinute, to_minute: toMinute,
      subscribed: form.get("notify") === "on",
    });
    if (error) return { message: "Could not save your waitlist entry. Check your options, dates and account age eligibility." };
  } else {
    const { error } = await client.rpc("favored_waitlist_update", args);
    if (error) return { message: "The waitlist entry could not be updated." };
  }
  revalidatePath("/account");
  return { ok: true, message: command === "leave" ? "You left the waitlist." : "Waitlist preferences saved." };
}

export async function updateRecoverySettings(business: string, enabled: boolean): Promise<ActionState> {
  if (!rowId.safeParse(business).success) return { message: "Studio unavailable." };
  const { client } = await requireIdentity();
  const { error } = await client.rpc("favored_studio_recovery", { studio_id: business, enabled_now: enabled });
  if (error) return { message: "Opening notifications could not be updated." };
  revalidatePath("/pro/calendar");
  return { ok: true, message: enabled ? "Opening notifications enabled." : "Opening notifications paused." };
}
