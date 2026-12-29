"use server";

import type { Json } from "@/lib/database.types";
import { requireIdentity } from "@/lib/session";
import { rowId } from "@/lib/validation";
import { revalidatePath } from "next/cache";

type SearchState = { result?: Json; message?: string };

type Search = "individual" | "group" | "dispute";

export async function findOperation(scope: Search, _: SearchState, form: FormData): Promise<SearchState> {
  const { client } = await requireIdentity();
  const search = String(form.get("reference") ?? "").trim();
  const valid = scope === "dispute" ? /^(dp|ch)_[A-Za-z0-9]{3,150}$/.test(search) : rowId.safeParse(search).success;
  if (!valid) return { message: "Enter the full reference." };
  const { data, error } = await client.rpc("favored_hq_operations", { scope, search });
  if (error) return { message: "This search is unavailable." };
  return data ? { result: data } : { message: "No matching records." };
}

export async function updateCaseWork(id: string, operation: string, _: { message: string; ok?: boolean }, form: FormData) {
  const { client } = await requireIdentity();
  if (!rowId.safeParse(id).success || !rowId.safeParse(operation).success) return { message: "Case unavailable." };
  const command = String(form.get("command") ?? "");
  const value = String(form.get("value") ?? "").trim();
  if (!["assign", "unassign", "priority", "note"].includes(command) || value.length > 2000) return { message: "Check the case update." };
  const { error } = await client.rpc("favored_hq_case_work", { wanted: id, operation, command, value });
  if (error) return { message: error.code === "22023" ? "Check the priority or current assignment." : "This case update is unavailable." };
  revalidatePath(`/admin/cases/${id}`);
  revalidatePath("/admin");
  return { ok: true, message: "Case updated." };
}
