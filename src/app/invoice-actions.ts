"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState } from "@/lib/action-state";
import { balanceMethod } from "@/lib/appointment-invoice";
import { requireIdentity } from "@/lib/session";
import { rowId } from "@/lib/validation";
import type { Json } from "@/lib/database.types";

function amountInCents(input: string) {
  const match = /^(\d{1,5})(?:\.(\d{1,2}))?$/.exec(input);
  if (!match) return undefined;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return cents > 0 && cents <= 1_000_000 ? cents : undefined;
}

export async function updateInvoice(booking: string, command: string, operation: string, target: string | null,
  _: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireIdentity();
  if (!rowId.safeParse(booking).success || !rowId.safeParse(operation).success ||
    (target !== null && !rowId.safeParse(target).success)) return { message: "This invoice action is unavailable." };
  const string = (name: string) => String(form.get(name) ?? "").trim();
  const payload: Record<string, Json> = {};
  if (target) payload.target = target;
  const addOn = string("add-on");
  if (addOn) {
    if (!rowId.safeParse(addOn).success) return { message: "Choose an add-on from the service menu." };
    payload.add_on = addOn;
  }
  if (["add-charge", "discount", "record-payment", "record-refund"].includes(command)) {
    const cents = amountInCents(string("amount"));
    if (!addOn && !cents) return { message: "Enter an amount between $0.01 and $10,000.00." };
    if (cents) payload.cents = cents;
  }
  if (command === "add-charge" || command === "discount") {
    payload.description = string("description");
    payload.agreement = string("agreement");
    const minutes = z.coerce.number().int().min(0).max(720).safeParse(string("minutes"));
    if (!minutes.success) return { message: "Enter up to 720 additional minutes." };
    payload.minutes = minutes.data;
  }
  if (command === "record-payment") payload.method = string("method");
  if (command === "record-payment" || command === "record-refund" || payload.agreement === "verbal") {
    const reportedTime = string("occurred-at");
    if (reportedTime && !z.iso.datetime({ offset: true }).safeParse(reportedTime).success) return { message: "Enter a valid date and time." };
    payload.occurred_at = reportedTime || new Date().toISOString();
    payload.note = string("note");
  }
  if (command === "propose-methods") {
    const methods = z.array(balanceMethod).min(1).max(6).safeParse(form.getAll("balance-method"));
    if (!methods.success) return { message: "Select at least one balance payment method." };
    payload.methods = methods.data;
  }
  if (form.has("reason")) payload.reason = string("reason");
  const { error } = await client.rpc("favored_update_invoice", { wanted: booking, command, operation, payload });
  if (error) return { message: error.code === "22023" ? error.message : "This invoice action could not be saved. Refresh and try again." };
  revalidatePath(`/bookings/${booking}`);
  revalidatePath(`/pro/appointments/${booking}`);
  revalidatePath(`/pro/calendar/${booking}`);
  revalidatePath("/pro/earnings");
  return { ok: true, message: "Invoice updated." };
}

export async function saveBalanceMethods(_: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireIdentity();
  const methods = z.array(balanceMethod).min(1).max(6).safeParse(form.getAll("balance-method"));
  if (!methods.success) return { message: "Select at least one balance payment method." };
  const { error } = await client.rpc("favored_save_balance_methods", { methods: methods.data });
  if (error) return { message: "Payment methods could not be saved." };
  revalidatePath("/pro/settings/payments");
  revalidatePath("/book/[slug]", "page");
  revalidatePath("/p/[slug]", "page");
  return { ok: true, message: "Balance payment methods saved." };
}

export async function reviewInvoiceLine(caseId: string, booking: string, line: string, operation: string,
  _: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireIdentity();
  const decision = z.enum(["keep", "remove"]).safeParse(form.get("decision"));
  const explanation = z.string().trim().min(1).max(500).safeParse(form.get("reason"));
  if (!decision.success || !explanation.success || ![caseId, booking, line, operation].every(value => rowId.safeParse(value).success)) {
    return { message: "Choose a resolution and enter a reason." };
  }
  const { error } = await client.rpc("favored_review_invoice_line", {
    wanted_case: caseId, line_id: line, decision: decision.data, explanation: explanation.data, operation,
  });
  if (error) return { message: error.code === "22023" ? error.message : "This case resolution was unavailable." };
  revalidatePath(`/admin/cases/${caseId}`);
  revalidatePath(`/bookings/${booking}`);
  revalidatePath(`/pro/appointments/${booking}`);
  return { ok: true, message: "Invoice decision saved." };
}
