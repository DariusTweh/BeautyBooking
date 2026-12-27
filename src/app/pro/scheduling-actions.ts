"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { invalid, type ActionState } from "@/lib/action-state";
import { bookingDate, parseSchedule, scheduleWindow } from "@/lib/booking-validation";
import { getOwnBusiness, requireIdentity } from "@/lib/session";
import { businessInput, rowId } from "@/lib/validation";

export async function changeSchedule(_: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireIdentity();
  const parsed = parseSchedule(form);
  if (!parsed.success) return invalid(parsed.error);
  const data = parsed.data;
  if (data.operation === "settings" && form.get("terms_reviewed") !== "on") return {
    message: "Review your client terms before saving.",
    fields: { terms_reviewed: ["Confirm that you reviewed the terms."] },
  };
  const window = "opens" in data ? scheduleWindow(data) : { opens: 0, closes: 0 };
  if (!window) return { message: "Closing must follow opening. Select ‘Closes next day’ for an overnight window." };
  const { error } = await client.rpc("booking_schedule_change", {
    operation: data.operation, weekday: "weekday" in data ? data.weekday : 0,
    local_day: "day" in data ? data.day : "1970-01-01", opens: window.opens, closes: window.closes,
    row_id: "id" in data ? data.id : "00000000-0000-0000-0000-000000000000",
    hold_minutes: "hold" in data ? data.hold : 15, terms: "terms" in data ? data.terms : "",
  });
  if (error) return { message: "Couldn't save this availability change." };
  revalidatePath("/pro/calendar", "layout");
  revalidatePath("/pro");
  return { ok: true, message: data.operation === "settings" ? "Booking policies saved for new quotes." : "Availability saved." };
}

export type InviteState = ActionState & { path?: string };

export async function createInvitation(_: ActionState, form: FormData): Promise<InviteState> {
  const { client } = await requireIdentity();
  const hours = z.enum(["24", "48", "72", "168"]).safeParse(form.get("hours"));
  if (!hours.success) return { message: "Select how long the invitation should last." };
  const { data, error } = await client.rpc("booking_invite_create", { valid_hours: Number(hours.data) });
  if (!data || error) return { message: "Couldn't create an invitation. Publish an invite-only profile first." };
  revalidatePath("/pro/invites");
  return { ok: true, message: "Invitation created.", path: `/invite/${data}` };
}

export async function revokeInvitation(id: string): Promise<ActionState> {
  const { client } = await requireIdentity();
  if (!rowId.safeParse(id).success) return { message: "This invitation is unavailable." };
  const { error } = await client.rpc("booking_invite_revoke", { wanted: id });
  if (error) return { message: "Couldn't revoke this invitation." };
  revalidatePath("/pro/invites");
  return { ok: true, message: "Invitation revoked." };
}

const weeklyWindows = z.array(z.object({
  weekday: z.number().int().min(0).max(6),
  opens: z.number().int().min(0).max(1439),
  closes: z.number().int().min(1).max(2879),
}).refine(item => item.closes > item.opens && item.closes <= item.opens + 1440)).max(70);

export async function saveWeeklyHours(
  previous: z.infer<typeof weeklyWindows>, timezone: string, _: ActionState, form: FormData,
): Promise<ActionState> {
  const { client } = await requireIdentity();
  let windows: unknown;
  try { windows = JSON.parse(String(form.get("windows"))); }
  catch { return { message: "Enter valid opening and closing times." }; }
  const parsed = weeklyWindows.safeParse(windows);
  const expected = weeklyWindows.safeParse(previous);
  if (!parsed.success || !expected.success) return { message: "Closing must follow opening. Select ‘Next day’ for overnight hours." };
  if (new Set(parsed.data.map(({ weekday, opens, closes }) => `${weekday}/${opens}/${closes}`)).size !== parsed.data.length) {
    return { message: "Remove duplicate work periods before saving." };
  }
  const { error } = await client.rpc("replace_weekly_hours", {
    windows: parsed.data, previous: expected.data, expected_timezone: timezone,
  });
  if (error?.code === "40001") return { message: "Availability changed in another session. Reload before saving." };
  if (error) return { message: "Couldn't save your weekly hours." };
  revalidatePath("/pro", "layout");
  return { ok: true, message: "Weekly hours saved." };
}

export async function saveTimeOff(timezone: string, _: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireIdentity();
  const dates = z.object({ first_day: bookingDate, last_day: bookingDate }).safeParse(Object.fromEntries(form));
  if (!dates.success || dates.data.last_day < dates.data.first_day) return { message: "Choose a start date and an end date in order." };
  const { error } = await client.rpc("record_time_off", { ...dates.data, expected_timezone: timezone });
  if (error?.code === "40001") return { message: "The time zone changed. Reload before saving time off." };
  if (error) return { message: "Choose up to 366 days of time off starting today or later." };
  revalidatePath("/pro", "layout");
  return { ok: true, message: "Time off saved." };
}

export async function saveScheduleTimezone(_: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireIdentity();
  const business = await getOwnBusiness();
  if (!business || business.status === "suspended") return { message: "This workspace is unavailable." };
  const timezone = businessInput.shape.timezone.safeParse(form.get("timezone"));
  if (!timezone.success) return invalid(timezone.error);
  if (form.get("confirm") !== "on") return { message: "Confirm how this change affects future availability." };
  const { error, data } = await client.from("businesses").update({ timezone: timezone.data })
    .eq("id", business.id).eq("timezone", String(form.get("previous"))).select("id").maybeSingle();
  if (error || !data) return { message: "Couldn't update the time zone. Reload and try again." };
  revalidatePath("/pro", "layout");
  return { ok: true, message: "Schedule time zone saved. Existing reservations keep their booked times." };
}

export async function saveBookingWindow(_: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireIdentity();
  const business = await getOwnBusiness();
  if (!business || business.status === "suspended") return { message: "Availability is unavailable for this workspace." };
  const input = z.object({
    advance_minutes: z.string().regex(/^\d{1,5}$/).transform(Number).pipe(z.number().int().max(10080)),
    horizon_days: z.string().regex(/^\d{1,2}$/).transform(Number).pipe(z.number().int().min(1).max(90)),
  }).refine(value => value.advance_minutes < value.horizon_days * 1440).safeParse(Object.fromEntries(form));
  if (!input.success) return { message: "Choose a notice period shorter than the booking horizon." };
  const { error } = await client.from("booking_windows").upsert({ business_id: business.id, ...input.data }, { onConflict: "business_id" });
  if (error) return { message: "Couldn’t save the booking window." };
  revalidatePath("/pro/calendar/availability");
  return { ok: true, message: "Booking window saved." };
}

export async function saveReminderSettings(_: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireIdentity();
  const business = await getOwnBusiness();
  if (!business || business.status === "suspended") return { message: "Reminder settings are unavailable." };
  const optionalNumber = (maximum: number) => z.union([
    z.literal("").transform(() => null),
    z.string().regex(/^\d{1,3}$/).transform(Number).pipe(z.number().int().min(1).max(maximum)),
  ]);
  const input = z.object({
    preparation: z.string().trim().max(500),
    dropoff_hours: optionalNumber(168),
    cancellation_hours: optionalNumber(168),
    late_minutes: optionalNumber(120),
  }).safeParse(Object.fromEntries(form));
  if (!input.success) return { message: "Check your preparation text and reminder times." };
  const { error } = await client.from("stylist_reminder_settings").upsert({
    business_id: business.id, ...input.data,
    enabled: form.get("enabled") === "on", washed_hair: form.get("washed_hair") === "on",
    balance_reminder: form.get("balance_reminder") === "on",
  }, { onConflict: "business_id" });
  if (error) return { message: "Couldn’t save reminder settings." };
  revalidatePath("/pro/calendar/availability");
  return { ok: true, message: "Preparation and reminders saved for new quotes." };
}
