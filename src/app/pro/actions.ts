"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { menuDetailsInput, serviceMenuDescription } from "@/lib/service-templates";
import { invalid, type ActionState } from "@/lib/action-state";
import { getOwnBusiness, requireIdentity } from "@/lib/session";
import { stylistClassification, stylistDraftInput } from "@/lib/stylist-setup";
import { businessInput, privateDetailsInput, rowId, serviceInput } from "@/lib/validation";

export async function createStylistDraft(_: ActionState, form: FormData): Promise<ActionState> {
  const { client, userId } = await requireIdentity();
  const input = stylistDraftInput.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);

  const { name } = input.data;
  const slugStem = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 44).replace(/^-|-$/g, "");
  const { error } = await client.from("businesses").insert({
    ...input.data,
    professional_name: name,
    slug: `${slugStem || "studio"}-${randomUUID().slice(0, 18)}`,
    visibility: "invite_only",
  });

  if (error?.code === "23505") {
    // A concurrent request may have created the owner's workspace while this form was open.
    const current = await client.from("businesses").select("id").eq("owner_id", userId).maybeSingle();
    if (current.data) redirect("/pro");
  }
  if (error) return { message: "Couldn't open your workspace. Your entries are still here. Try again." };

  revalidatePath("/pro", "layout");
  redirect("/pro");
}

const profileInput = businessInput.extend({
  work_location_type: stylistClassification.shape.work_location_type.nullable().optional(),
  specialty: stylistClassification.shape.specialty.nullable().optional(),
});

export async function saveBusiness(_: ActionState, form: FormData): Promise<ActionState> {
  const { client, userId } = await requireIdentity();
  const values = Object.fromEntries(form);
  const input = profileInput.safeParse({
    ...values,
    work_location_type: values.work_location_type === "" ? null : values.work_location_type,
    specialty: values.specialty === "" ? null : values.specialty,
  });
  if (!input.success) return invalid(input.error);

  const business = await getOwnBusiness();
  if (business?.status === "suspended") return { message: "This profile is suspended." };

  const result = business
    ? await client.from("businesses").update({
      ...input.data,
      ...(input.data.work_location_type !== undefined && input.data.work_location_type !== "salon"
        ? { public_salon_address: null } : {}),
    }).eq("owner_id", userId).select("id").maybeSingle()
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

export async function saveSalonLocation(_: ActionState, form: FormData): Promise<ActionState> {
  const { client, userId } = await requireIdentity();
  const business = await getOwnBusiness();
  if (business?.work_location_type !== "salon" || business.status === "suspended") {
    return { message: "Select Salon in business details before setting a public location." };
  }

  const enabled = form.get("show_salon_address") === "on";
  const content = privateDetailsInput.safeParse({ exact_address: form.get("public_salon_address") });
  if (enabled && (!content.success || !content.data.exact_address)) {
    return { message: "Enter a commercial salon address to share it publicly.",
      fields: { public_salon_address: ["Enter an address of up to 300 characters."] } };
  }

  const { data, error } = await client.from("businesses")
    .update({ public_salon_address: enabled && content.success ? content.data.exact_address : null })
    .eq("owner_id", userId).eq("work_location_type", "salon").select("id").maybeSingle();
  if (error || !data) return { message: "Couldn't save the salon location. Your entries are still here. Try again." };
  revalidatePath("/pro/settings");
  revalidatePath(`/p/${business.slug}`);
  revalidatePath(`/book/${business.slug}`);
  return { ok: true, message: enabled ? "Salon address saved for your public page." : "Salon address hidden from your public page." };
}

export async function saveService(id: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireIdentity();
  const business = await getOwnBusiness();
  if (!business) return { message: "Create your business before adding services." };
  if (id !== null && !rowId.safeParse(id).success) return { message: "Invalid service." };

  const input = serviceInput.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);
  const details = menuDetailsInput.safeParse({
    notes: input.data.description,
    size: form.get("size") || undefined,
    length: form.get("length") || undefined,
    hair: form.get("hair") || undefined,
    addOn: form.get("addOn") ?? "",
    addOnMode: form.get("addOnMode") ?? "quote",
  });
  if (!details.success) return invalid(details.error);
  const { size, length, hair, addOn } = details.data;
  const menuDetails = size || length || hair || addOn ? details.data : null;
  const description = menuDetails ? serviceMenuDescription(menuDetails) : input.data.description;
  if (description.length > 1200) return {
    message: "Shorten the description so the service details fit.",
    fields: { description: ["The description and service details can total up to 1,200 characters."] },
  };
  const service = { ...input.data, description, menu_details: menuDetails };
  const result = id
    ? await client.from("services").update(service).eq("id", id).eq("business_id", business.id).select("id").maybeSingle()
    : await client.from("services").insert({ ...service, business_id: business.id }).select("id").single();

  if (result.error || !result.data) return { message: "Couldn't save this service." };
  revalidatePath("/pro/services");
  revalidatePath("/pro");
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
  revalidatePath("/pro");
  return { ok: true, message: "Service deleted." };
}
