"use server";

import { revalidatePath } from "next/cache";
import { invalid, type ActionState } from "@/lib/action-state";
import { getOwnBusiness, requireIdentity } from "@/lib/session";
import { businessInput, privateDetailsInput, rowId, serviceInput } from "@/lib/validation";

export async function saveBusiness(_: ActionState, form: FormData): Promise<ActionState> {
  const { client, userId } = await requireIdentity();
  const input = businessInput.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);

  const business = await getOwnBusiness();
  if (business?.status === "suspended") return { message: "This profile is suspended." };

  const result = business
    ? await client.from("businesses").update(input.data).eq("owner_id", userId).select("id").maybeSingle()
    : await client.from("businesses").insert(input.data).select("id").single();

  if (result.error?.code === "23505") {
    if (result.error.message.includes("businesses_slug_key")) {
      return { message: "That booking slug is already in use.", fields: { slug: ["Choose another booking slug."] } };
    }
    return { message: "Your business was created in another session. Reload the page and try again." };
  }
  if (result.error || !result.data) return { message: "Couldn't save your business." };
  revalidatePath("/pro", "layout");
  return { ok: true, message: business ? "Profile saved." : "Draft created." };
}

export async function changePublication(
  target: "draft" | "published",
): Promise<ActionState> {
  const { client, userId } = await requireIdentity();
  if (target !== "draft" && target !== "published") return { message: "Invalid publication status." };
  const previous = target === "published" ? "draft" : "published";
  const { data, error } = await client.from("businesses").update({ status: target })
    .eq("owner_id", userId).eq("status", previous).select("id").maybeSingle();
  if (error || !data) return { message: "Couldn't change publication. Reload the page for the current status." };
  revalidatePath("/pro", "layout");
  return { ok: true, message: target === "published" ? "Profile published." : "Profile returned to draft." };
}

export async function savePrivateDetails(_: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireIdentity();
  const business = await getOwnBusiness();
  if (!business) return { message: "Create a business before adding private details." };
  const input = privateDetailsInput.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);

  const { error } = await client.rpc("set_business_address", {
    for_business: business.id,
    address: input.data.exact_address,
  });
  if (error) return { message: "Couldn't save your private details." };
  revalidatePath("/pro/settings");
  return { ok: true, message: "Private details saved." };
}

export async function saveService(id: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireIdentity();
  const business = await getOwnBusiness();
  if (!business) return { message: "Create your business before adding services." };
  if (id !== null && !rowId.safeParse(id).success) return { message: "Invalid service." };

  const input = serviceInput.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);
  const result = id
    ? await client.from("services").update(input.data).eq("id", id).eq("business_id", business.id).select("id").maybeSingle()
    : await client.from("services").insert({ ...input.data, business_id: business.id }).select("id").single();

  if (result.error || !result.data) return { message: "Couldn't save this service." };
  revalidatePath("/pro/services");
  return { ok: true, message: id ? "Service updated." : "Service added." };
}

export async function deleteService(id: string): Promise<ActionState> {
  const { client } = await requireIdentity();
  const business = await getOwnBusiness();
  if (!business || !rowId.safeParse(id).success) return { message: "Service unavailable." };

  const { data, error } = await client.from("services").delete()
    .eq("id", id).eq("business_id", business.id).select("id").maybeSingle();
  if (error || !data) return { message: "Couldn't delete this service." };
  revalidatePath("/pro/services");
  return { ok: true, message: "Service deleted." };
}
