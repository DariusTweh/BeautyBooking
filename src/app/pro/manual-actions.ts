"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { invalid, type ActionState } from "@/lib/action-state";
import { getOwnBusiness, requireIdentity } from "@/lib/session";
import { price, rowId } from "@/lib/validation";

const clientInput = z.object({
  name: z.string().trim().min(1, "Enter a client name.").max(120),
  email: z.union([z.literal(""), z.email()]).transform(value => value || null),
  phone: z.string().trim().max(40).refine(value => !value || /^[+()\d .-]{3,40}$/.test(value), "Enter a valid contact number.").transform(value => value || null),
  contact_preference: z.enum(["none", "email", "phone", "whatsapp"]),
  private_notes: z.string().trim().max(2000),
});

export async function saveStylistClient(id: string | null, next: "directory" | "manual", _: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireIdentity();
  const business = await getOwnBusiness();
  if (!business || business.status === "suspended" || (id !== null && !rowId.safeParse(id).success)) {
    return { message: "This client record is unavailable." };
  }
  const input = clientInput.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);
  const result = id
    ? await client.from("stylist_clients").update(input.data).eq("business_id", business.id).eq("id", id).select("id").maybeSingle()
    : await client.from("stylist_clients").insert({ ...input.data, business_id: business.id }).select("id").single();
  if (result.error || !result.data) return { message: "Couldn't save this client." };
  revalidatePath("/pro/clients");
  if (!id) redirect(next === "manual" ? `/pro/calendar/manual/new?client=${result.data.id}` : `/pro/clients/${result.data.id}`);
  return { ok: true, message: "Client details saved." };
}

const slotInput = z.object({
  start: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Choose a local start time."),
  occurrence: z.enum(["first", "second"]),
});
const appointmentInput = slotInput.extend({
  client: rowId,
  service: rowId,
  minutes: z.string().regex(/^\d{1,4}$/).transform(Number).pipe(z.number().int().min(5).max(1440)),
  price_cents: price,
  deposit_cents: price,
}).refine(value => value.deposit_cents <= value.price_cents, { path: ["deposit_cents"], message: "Deposit cannot exceed the total." });

export async function writeManualAppointment(
  id: string, operation: "create" | "reschedule" | "cancel" | "complete" | "no_show" | "capture_external",
  expectedTimezone: string, _: ActionState, form: FormData,
): Promise<ActionState> {
  const { client } = await requireIdentity();
  if (!rowId.safeParse(id).success) return { message: "Invalid appointment." };
  const data = Object.fromEntries(form);
  const result = operation === "create" ? appointmentInput.safeParse(data) : operation === "reschedule" ? slotInput.safeParse(data)
    : operation === "capture_external" ? z.object({ external_paid_cents: price }).safeParse(data)
    : z.object({}).safeParse({});
  if (!result.success) return invalid(result.error);
  const saved = await client.rpc("write_manual_appointment", {
    operation, wanted: id, details: { ...result.data, timezone: expectedTimezone },
  });
  if (saved.error || !saved.data) return {
    message: saved.error?.code === "23P01" ? "That time overlaps an appointment or active hold."
      : saved.error?.code === "22023" ? "Check the appointment time, working hours, and amounts."
      : "This appointment or its selected client or service is unavailable.",
  };
  revalidatePath("/pro", "layout");
  if (operation === "create") redirect(`/pro/calendar/manual/${id}`);
  return { ok: true, message: operation === "capture_external" ? "External payment recorded." : "Appointment updated." };
}

export async function linkStylistClient(booking: string, _: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireIdentity();
  const selected = rowId.safeParse(form.get("client"));
  if (!rowId.safeParse(booking).success || !selected.success) return { message: "Choose a client record." };
  const { data, error } = await client.rpc("link_stylist_client", { appointment: booking, wanted_client: selected.data });
  if (error || !data) return { message: "Couldn’t link this booking. Check whether another client record is already linked." };
  revalidatePath("/pro/clients");
  redirect(`/pro/clients/${data}`);
}
