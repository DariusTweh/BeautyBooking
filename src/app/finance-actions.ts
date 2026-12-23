"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireIdentity } from "@/lib/session";
import type { ActionState } from "@/lib/action-state";

export async function decideFinance(_: ActionState, data: FormData): Promise<ActionState> {
  const { client } = await requireIdentity();
  const id = String(data.get("review_id") ?? "");
  const decision = String(data.get("decision") ?? "");
  const note = String(data.get("note") ?? "").trim();
  if (!z.uuid().safeParse(id).success || !["approve", "reject"].includes(decision) || note.length < 1 || note.length > 2000)
    return { message: "Enter a valid human decision and reason." };
  const { error } = await client.rpc("finance_review_decide", { wanted: id, approve: decision === "approve", note });
  if (error) return { message: error.code === "42501" ? "Finance staff authorization is required." : "This review is no longer pending." };
  revalidatePath("/admin");
  return { message: decision === "approve" ? "Approved for the separate adjustment worker." : "Rejected with an audit trail.", ok: true };
}

export async function queueFinanceExecution(_: ActionState, data: FormData): Promise<ActionState> {
  const { client } = await requireIdentity();
  const id = String(data.get("review_id") ?? "");
  if (!z.uuid().safeParse(id).success) return { message: "Enter a valid finance review." };
  const { error } = await client.rpc("finance_execution_queue", { wanted: id });
  if (error) return { message: error.code === "42501" ? "Finance staff authorization is required." : "Only approved reviews can be queued." };
  revalidatePath("/admin");
  return { message: "Queued for the controlled sandbox finance worker.", ok: true };
}
