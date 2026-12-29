"use server";


import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireIdentity } from "@/lib/session";
import type { Json } from "@/lib/database.types";
import type { ActionState } from "@/lib/action-state";
import { hasAllowedImageSignature, slug } from "@/lib/validation";

const commands = z.enum(["message","review","report","late_fee","impersonation","verification_request","verification_decide","case_evidence","case_decide","notice_read"]);
const field = (data: FormData, key: string) => {
  const value = data.get(key);
  return typeof value === "string" ? value.trim() : "";
};

export async function writeTrust(command: string, target: string, operation: string, _: ActionState, data: FormData): Promise<ActionState> {
  const { client } = await requireIdentity();
  const selector = command === "impersonation" ? slug : z.uuid();
  if (!commands.safeParse(command).success || !selector.safeParse(target).success || !z.uuid().safeParse(operation).success)
    return { message: "This request is unavailable." };
  const body = field(data,"body");
  if (body.length > 2000) return { message: "Please shorten your description." };
  const payload: Record<string, Json> = { target, operation, body };
  for (const key of ["kind","outcome","scope","expires","charge","cents","rating"]) {
    const value = field(data,key);
    if (value.length > 180) return { message: "One of the fields is too long." };
    if (value) payload[key] = value;
  }
  const attachment = data.get("attachment");
  if (command === "message" && attachment instanceof File && attachment.size) {
    const bytes = new Uint8Array(await attachment.arrayBuffer());
    if (!["image/png","image/jpeg"].includes(attachment.type) || attachment.size > 204800 || !hasAllowedImageSignature(attachment.type, bytes))
      return { message: "Attach a PNG or JPEG up to 200 KB." };
    payload.mime = attachment.type;
    payload.content = Buffer.from(bytes).toString("base64");
  }
  const { error } = command === "late_fee"
    ? await client.rpc("report_appointment_late_fee", { wanted: target, operation, explanation: body })
    : await client.rpc("trust_write", { command, payload });
  if (error) return { message: error.code === "23505" ? "This item was already submitted or has an open case."
    : error.code === "22023" ? "This action is unavailable for the current status or needs more information."
      : "Couldn't submit this request." };
  for (const path of ["/account","/pro/trust","/pro/earnings","/admin","/support/[id]","/admin/cases/[id]","/bookings/[id]","/pro/calendar/[id]","/p/[slug]"])
    revalidatePath(path, path.includes("[") ? "page" : undefined);
  return { message: command === "notice_read" ? "Marked as read." : "Saved.", ok: true };
}
