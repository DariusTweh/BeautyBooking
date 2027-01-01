"use server";

import { wakeBookingWorkers } from "@/lib/booking-background";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { recordLegalConsent } from "@/lib/legal-server";
import { requireIdentity } from "@/lib/session";
import type { ActionState } from "@/lib/action-state";
import type { Json } from "@/lib/database.types";

const governanceCommands = z.enum(["entity", "service-review", "hold", "release-hold", "retention", "tax"]);
const appointmentCommands = z.enum([
  "block", "unblock", "check-in", "record-arrival", "confirm-arrival", "delay", "report-no-show", "challenge-no-show", "confirm-no-show", "dismiss-no-show",
  "assess-late", "waive-late", "challenge-late", "review-late", "dismiss-late",
  "external-balance", "confirm", "dispute",
  "appeal-no-show", "uphold-no-show-appeal", "reverse-no-show-appeal",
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

export async function issueProfessionalCaseWarning(id: string, operation: string, _: ActionState, form: FormData): Promise<ActionState> {
  const reason = z.string().trim().min(1).max(500).safeParse(form.get("reason"));
  if (!z.uuid().safeParse(id).success || !z.uuid().safeParse(operation).success || !reason.success) {
    return { message: "Enter a warning reason of up to 500 characters." };
  }
  const { client } = await requireIdentity();
  const { error } = await client.rpc("favored_professional_case_warning", { wanted: id, operation, reason: reason.data });
  if (error) return { message: "An independent authorized reviewer must record this warning." };
  revalidatePath(`/admin/cases/${id}`);
  revalidatePath(`/support/${id}`);
  return { ok: true, message: "Professional warning recorded." };
}

export async function writeOperationalAppointment(id: string, command: string, _: ActionState, form: FormData): Promise<ActionState> {
  if (!z.uuid().safeParse(id).success || !appointmentCommands.safeParse(command).success) return { message: "Appointment action unavailable." };
  const { client } = await requireIdentity();
  const payload = fields(form);
  if ((payload.note?.length ?? 0) > 500) return { message: "Keep the note to 500 characters." };
  const completion = ["external-balance", "confirm", "dispute"].includes(command);
  const appealCommand = command === "appeal-no-show" ? "file"
    : command === "uphold-no-show-appeal" ? "uphold" : command === "reverse-no-show-appeal" ? "reverse" : null;
  const { error } = appealCommand
    ? await client.rpc("favored_no_show_appeal", { wanted: id, command: appealCommand, note: payload.note })
    : completion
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
  if (!error) revalidatePath("/account");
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
    return { message: "Choose an available time and confirm the request." };
  }
  const { client } = await requireIdentity();
  if (!await recordLegalConsent(client, "individual", id, form)) return { message: "Review and accept the current Favored agreements." };
  const { data, error } = await client.rpc("favored_v1_reschedule", { wanted: id, operation, starts: starts.data });
  if (error) return { message: "This appointment could not be moved. Check that the proposed time is available." };
  revalidatePath(`/bookings/${id}`);
  revalidatePath("/pro/calendar");
  revalidatePath(`/pro/appointments/${id}`);
  if (data === "pending" || data === "free_confirmed") wakeBookingWorkers();
  if (data === "free_confirmed" || data === "approved") return { ok: true, message: "Appointment rescheduled. Existing payments carry forward." };
  if (data === "pending") return { ok: true, message: "Request recorded. Your original appointment remains confirmed until a change is accepted." };
  return { message: "That request is closed. Choose a different available time." };
}

export async function approveReschedule(id: string, request: string): Promise<ActionState> {
  const { client } = await requireIdentity();
  if (!z.uuid().safeParse(id).success || !z.uuid().safeParse(request).success) return { message: "Request unavailable." };
  const { error } = await client.rpc("favored_approve_reschedule", { wanted: id, request_id: request });
  if (error) return { message: "The requested time is no longer available. The original appointment remains confirmed." };
  wakeBookingWorkers();
  revalidatePath(`/bookings/${id}`);
  revalidatePath("/pro/calendar");
  revalidatePath(`/pro/appointments/${id}`);
  return { ok: true, message: "Appointment moved. Existing payments carry forward." };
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

export async function authorizeCancellationRefund(id: string, charge: string, operation: string, _: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireIdentity();
  const reason = String(form.get("reason") ?? "").trim();
  if (!z.uuid().safeParse(id).success || !z.uuid().safeParse(operation).success || !/^ch_[a-zA-Z0-9]{1,100}$/.test(charge) ||
      !reason || reason.length > 2000) return { message: "Enter a reason to authorize this refund." };
  const { error } = await client.rpc("favored_v1_refund", { wanted: id, charge_ref: charge, operation, reason });
  if (error) return { message: "Finance could not authorize this refund. Check any pending payment or fee reconciliation." };
  revalidatePath(`/admin/cases/${id}`);
  revalidatePath(`/support/${id}`);
  return { ok: true, message: "Refund authorized. Provider settlement is pending." };
}

export async function approveGroupParticipation(event: string, place: string, _: ActionState, form: FormData): Promise<ActionState> {
  const reason = z.string().trim().min(1).max(500).safeParse(form.get("reason"));
  if (!reason.success || ![event, place].every(id => z.uuid().safeParse(id).success)) {
    return { message: "Enter a reason for the approval." };
  }
  const { client } = await requireIdentity();
  const { error } = await client.rpc("favored_v1_group_participation", { wanted: event, place, reason: reason.data });
  if (error) return { message: "This participant is unavailable for approval. Review the current quote and claimed place." };
  revalidatePath(`/pro/groups/${event}`);
  return { ok: true, message: "Participation approved for this place and quote." };
}

export async function withdrawAccountDeletion(): Promise<ActionState> {
  const { client, userId } = await requireIdentity();
  const { error } = await client.rpc("favored_v1_privacy_request", { wanted: userId, command: "withdraw" });
  if (error) return { message: "The request could not be withdrawn. Contact Favored privacy support for review." };
  revalidatePath("/account");
  return { ok: true, message: "Deletion request withdrawn." };
}

export async function reviewAccountDeletion(id: string, command: "confirm-identity" | "minimize-preferences", _: ActionState, form: FormData): Promise<ActionState> {
  const reason = z.string().trim().min(1).max(1000).safeParse(form.get("reason"));
  if (!z.uuid().safeParse(id).success || !reason.success) return { message: "Record the review reason." };
  const { client } = await requireIdentity();
  const { error } = await client.rpc("favored_v1_privacy_request", { wanted: id, command, reason: reason.data });
  if (error) return { message: error.code === "42501" ? "Sign in as a legal reviewer with multifactor authentication." :
    "Review the outstanding obligations and recovery date before proceeding." };
  revalidatePath("/admin/governance");
  return { ok: true, message: "Privacy review recorded." };
}

export async function previewReferenceRetention(): Promise<ActionState> {
  const { client } = await requireIdentity();
  const { data, error } = await client.rpc("favored_v1_retention_preview");
  return error ? { message: "Sign in as a legal reviewer with multifactor authentication." }
    : { ok: true, message: `${data.eligible_batch} eligible reference photos in this preview batch.` };
}

export async function classifyReleasedDeposit(booking: string, operation: string, _: ActionState, form: FormData): Promise<ActionState> {
  const classification = z.enum(["voluntary_recovery", "financially_invalidated", "reliability_only"]).safeParse(form.get("classification"));
  const note = z.string().trim().min(3).max(2000).safeParse(form.get("note"));
  const amount = form.get("refund");
  const principal = typeof amount === "string" && /^\d{1,7}(\.\d{1,2})?$/.test(amount) ? Math.round(Number(amount) * 100) : undefined;
  if (!z.uuid().safeParse(booking).success || !z.uuid().safeParse(operation).success || !classification.success || !note.success
    || (classification.data === "voluntary_recovery" && !principal)) {
    return { message: "Enter a decision reason and a valid amount if requesting a voluntary refund." };
  }
  const { client } = await requireIdentity();
  const { error } = await client.rpc("favored_release_financial_decision", { wanted: booking, operation,
    classification: classification.data, note: note.data, principal });
  if (error) return { message: "The financial decision could not be saved. Check the existing case and refund state." };
  revalidatePath("/admin");
  revalidatePath(`/pro/appointments/${booking}`);
  revalidatePath(`/bookings/${booking}`);
  return { ok: true, message: classification.data === "voluntary_recovery" ? "Voluntary refund submitted for finance approval." : "Finance decision recorded." };
}
