"use server";

import { z } from "zod";
import { requireIdentity } from "@/lib/session";
import type { Json } from "@/lib/database.types";

const input = z.discriminatedUnion("scope", [
  z.object({ scope: z.literal("stylist"), lookup: z.string().trim().min(2).max(100) }),
  z.object({ scope: z.literal("customer"), lookup: z.string().trim().pipe(z.email().max(254)) }),
]);

export type DirectoryState = { result?: Json; message?: string };

export async function lookupDirectory(scope: "stylist" | "customer", _: DirectoryState, form: FormData): Promise<DirectoryState> {
  const { client } = await requireIdentity();
  const query = input.safeParse({ scope, lookup: form.get("lookup") });
  if (!query.success) return { message: scope === "customer" ? "Enter the full customer email address." : "Enter at least two characters." };
  const { data, error } = await client.rpc("favored_hq_lookup", query.data);
  if (error) return { message: error.code === "42501" ? "Directory access is unavailable." : "The directory is temporarily unavailable." };
  if (data === null || Array.isArray(data) && !data.length) return { message: "No matches found." };
  return { result: data };
}
