"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireIdentity } from "@/lib/session";
import { legalDocuments } from "@/lib/legal";
import type { ActionState } from "@/lib/action-state";
import type { Json } from "@/lib/database.types";

const fields = {
  draft: z.object({
    slug: z.enum(Object.keys(legalDocuments)),
    version: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9.-]{0,31}$/),
    title: z.string().trim().min(1).max(120),
    summary: z.string().trim().min(1).max(500),
    body: z.string().trim().min(1).max(40000),
  }),
  approve: z.object({ id: z.uuid(), confirm: z.literal("yes") }),
  schedule: z.object({ id: z.uuid(), effective: z.iso.datetime({ offset: true }), material: z.literal("true").optional() }),
  unschedule: z.object({ id: z.uuid() }),
  "case-open": z.object({
    subject: z.uuid(),
    kind: z.enum(["privacy", "enforcement", "appeal"]),
    reason: z.string().trim().min(1).max(2000),
  }),
  "case-resolve": z.object({ id: z.uuid(), outcome: z.string().trim().min(1).max(2000) }),
};

export async function updateLegal(operation: keyof typeof fields, _: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireIdentity();
  if (!Object.hasOwn(fields, operation)) return { message: "Unknown legal operation." };
  const parsed = fields[operation].safeParse(Object.fromEntries(form));
  if (!parsed.success) return { message: "Check the fields and any required confirmation. Use ISO 8601 with a time zone for publication." };
  const { error } = await client.rpc("favored_legal_staff", { command: operation, payload: parsed.data });
  if (error) return { message: error.code === "42501" ? "This operation is unavailable to your account." :
    error.code === "23505" ? "This version or publication time already exists." :
      error.code === "22023" ? "Review draft markers, owner approval, operating entity details and publication timing." : "The legal update could not be saved." };
  revalidatePath("/admin/legal");
  return { ok: true, message: "Legal record updated." };
}

export async function lookupAcceptance(_: ActionState & { result?: Json }, form: FormData): Promise<ActionState & { result?: Json }> {
  const { client } = await requireIdentity();
  const account = z.uuid().safeParse(form.get("account"));
  if (!account.success) return { message: "Enter an account UUID." };
  const { data, error } = await client.rpc("favored_legal_staff", { command: "lookup", payload: { account: account.data } });
  if (error) return { message: "Acceptance lookup is unavailable to this account." };
  return { ok: true, message: "Lookup complete.", result: { account: account.data, records: data } };
}
