"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { recordLegalConsent } from "@/lib/legal-server";
import { requireIdentity } from "@/lib/session";
import type { ActionState } from "@/lib/action-state";
import type { Json } from "@/lib/database.types";

const governanceCommands = z.enum(["entity", "service-review", "hold", "release-hold", "retention", "tax"]);
const appointmentCommands = z.enum([
  "block", "unblock", "check-in", "delay", "report-no-show", "challenge-no-show", "confirm-no-show", "dismiss-no-show",
  "assess-late", "waive-late", "challenge-late", "review-late", "dismiss-late",
  "external-balance", "confirm", "dispute",
]);

function fields(form: FormData) {
  return Object.fromEntries([...form].filter(([name]) => !name.startsWith("$ACTION")).map(([name, value]) => [name, String(value).trim()]));
}

export async function writeGovernance(command: string, _: ActionState, form: FormData): Promise<ActionState> {
  if (!governanceCommands.safeParse(command).success) return { message: "Choose an available action." };
  const payload = fields(form);
  if (Object.values(payload).some(value => value.length > 1500)) return { message: "Shorten the notes before saving." };
  if (payload.expires === "") delete payload.expires;
  const { client } = await requireIdentity();
  const { error } = await client.rpc("favored_v1_governance", { command, payload });
  if (error) return { message: error.code === "42501" ? "This action is unavailable to your account." :
    "Check the required information and effective dates before saving." };
  revalidatePath("/admin/governance");
  return { ok: true, message: "Record saved." };
}

export async function writeOperationalAppointment(id: string, command: string, _: ActionState, form: FormData): Promise<ActionState> {
  if (!z.uuid().safeParse(id).success || !appointmentCommands.safeParse(command).success) return { message: "Appointment action unavailable." };
  const { client } = await requireIdentity();
  const payload = fields(form);
  if ((payload.note?.length ?? 0) > 500) return { message: "Keep the note to 500 characters." };
  const completion = ["external-balance", "confirm", "dispute"].includes(command);
  const { error } = completion
    ? await client.rpc("favored_v1_completion", { wanted: id, command, method: payload.method })
    : await client.rpc("favored_v1_appointment", { wanted: id, command, payload: payload as Json });
  if (error) return { message: "This action is unavailable at the current appointment stage. Check the details and try again." };
  for (const path of [`/bookings/${id}`, `/pro/calendar/${id}`, `/pro/appointments/${id}`, "/admin/governance", "/pro/calendar", "/account"]) {
    revalidatePath(path);
  }
  return { ok: true, message: "Appointment record updated." };
}

export async function requestAccountDeletion(_: ActionState, form: FormData): Promise<ActionState> {
  if (form.get("confirm") !== "on") return { message: "Confirm you want to request account deletion." };
  const { client } = await requireIdentity();
  const { error } = await client.rpc("favored_request_account_deletion", {});
  return error ? { message: "Your request could not be recorded. Try again or contact Favored Help." }
    : { ok: true, message: "Deletion request recorded for review. You can still access appointments and receipts." };
}

export async function attestAdult(_: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireIdentity();
  const { error } = await client.rpc("favored_v1_attest_adult", { attested: form.get("adult") === "on" });
  return error ? { message: "Confirm your age eligibility to continue." } : { ok: true, message: "Age eligibility recorded." };
}

export async function requestReschedule(id: string, operation: string, _: ActionState, form: FormData): Promise<ActionState> {
  const starts = z.iso.datetime({ offset: true }).safeParse(form.get("starts"));
  if (!starts.success || !z.uuid().safeParse(id).success || !z.uuid().safeParse(operation).success || form.get("confirm") !== "on") {
    return { message: "Enter the proposed start with a time zone, then confirm the request." };
  }
  const { client } = await requireIdentity();
  if (!await recordLegalConsent(client, "individual", id, form)) return { message: "Review and accept the current Favored agreements." };
  const { data, error } = await client.rpc("favored_v1_reschedule", { wanted: id, operation, starts: starts.data });
  if (error) return { message: "This appointment could not be moved. Check that the proposed time is available." };
  revalidatePath(`/bookings/${id}`);
  revalidatePath(`/pro/calendar/${id}`);
  return { ok: true, message: data === "free_confirmed" ? "Appointment rescheduled. Existing payments carry forward." :
    "Request recorded. Your original appointment remains confirmed until a change is accepted." };
}

export async function declineReschedule(id: string, request: string): Promise<ActionState> {
  const { client } = await requireIdentity();
  if (!z.uuid().safeParse(id).success || !z.uuid().safeParse(request).success) return { message: "Request unavailable." };
  const { error } = await client.rpc("favored_v1_decline_reschedule", { wanted: id, request_id: request });
  if (error) return { message: "Request is no longer available." };
  revalidatePath(`/bookings/${id}`);
  revalidatePath(`/pro/calendar/${id}`);
  return { ok: true, message: "Request declined. The original appointment remains confirmed." };
}

export async function updateRecoveryPreference(id: string, enabled: boolean): Promise<ActionState> {
  const { client } = await requireIdentity();
  if (!z.uuid().safeParse(id).success) return { message: "Appointment unavailable." };
  const { error } = await client.rpc("favored_v1_recovery_preference", { wanted: id, enabled });
  if (error) return { message: "Confirm your age eligibility in your account before enabling alerts." };
  revalidatePath(`/bookings/${id}`);
  return { ok: true, message: enabled ? "Available-time alerts enabled for this service and stylist." : "Available-time alerts disabled." };
}

export async function writeDispute(
  id: string,
  command: "submit" | "appeal" | "decide-appeal",
  operation: string,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  if (!z.uuid().safeParse(id).success || !z.uuid().safeParse(operation).success) return { message: "Case unavailable." };
  const { client } = await requireIdentity();
  const payload = fields(form);
  if (!payload.note || payload.note.length > 2000) return { message: "Describe what happened in up to 2,000 characters." };
  const { data, error } = await client.rpc("favored_v1_dispute", { command, wanted: id, payload: { ...payload, operation } });
  if (error) return { message: "The case could not be updated. Check the category, booking and review permissions." };
  const updated = z.object({ id: z.uuid() }).safeParse(data);
  if (updated.success) {
    revalidatePath(`/support/${updated.data.id}`);
    revalidatePath(`/admin/cases/${updated.data.id}`);
  }
  revalidatePath(`/bookings/${id}`);
  revalidatePath(`/pro/calendar/${id}`);
  return { ok: true, message: "Case information recorded." };
}
