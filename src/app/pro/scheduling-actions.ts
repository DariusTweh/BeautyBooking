"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { invalid, type ActionState } from "@/lib/action-state";
import { parseSchedule, scheduleWindow } from "@/lib/booking-validation";
import { requireIdentity } from "@/lib/session";
import { rowId } from "@/lib/validation";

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
