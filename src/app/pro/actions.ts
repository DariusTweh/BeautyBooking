"use server";

import { legalConsentMessage, recordLegalConsent } from "@/lib/legal-server";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { menuDetailsInput, optionGroupsInput, serviceMenuDescription } from "@/lib/service-templates";
import { invalid, type ActionState } from "@/lib/action-state";
import { getOwnBusiness, requireIdentity } from "@/lib/session";
import { stylistClassification, stylistDraftInput, type ServiceImportState } from "@/lib/stylist-setup";
import { businessInput, price, privateDetailsInput, rowId, serviceInput } from "@/lib/validation";

export async function createStylistDraft(_: ActionState, form: FormData): Promise<ActionState> {
  const { client, userId } = await requireIdentity();
  const input = stylistDraftInput.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);

  if (!await recordLegalConsent(client, "stylist", userId, form)) return { message: legalConsentMessage };
  const { name } = input.data;
  const slugStem = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 44).replace(/^-|-$/g, "");
  const { error } = await client.from("businesses").insert({
    ...input.data,
    professional_name: name,
    slug: `${slugStem || "studio"}-${randomUUID().slice(0, 18)}`,
    visibility: "invite_only",
    setup_step: 1,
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
  const business = await getOwnBusiness();
  const input = profileInput.safeParse({
    ...values,
    timezone: business?.timezone ?? values.timezone,
    work_location_type: values.work_location_type === "" ? null : values.work_location_type,
    specialty: values.specialty === "" ? null : values.specialty,
  });
  if (!input.success) return invalid(input.error);

  if (!business && !await recordLegalConsent(client, "stylist", userId, form)) return { message: legalConsentMessage };
  if (business?.status === "suspended") return { message: "This profile is suspended." };

  const { timezone, ...profile } = input.data;
  const result = business
    ? await client.from("businesses").update({
      ...profile,
      ...(input.data.work_location_type !== undefined && input.data.work_location_type !== "salon"
        ? { public_salon_address: null } : {}),
    }).eq("owner_id", userId).select("id").maybeSingle()
    : await client.from("businesses").insert({ ...profile, timezone }).select("id").single();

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
  target: "draft" | "published", visibility?: "public" | "invite_only", _?: ActionState, form?: FormData,
): Promise<ActionState> {
  const { client, userId } = await requireIdentity();
  if (target !== "draft" && target !== "published") return { message: "Invalid publication status." };
  const business = await getOwnBusiness();
  if (visibility !== undefined && visibility !== "public" && visibility !== "invite_only") return { message: "Choose a booking page visibility." };
  if (target === "published" && business?.setup_step !== null && business?.setup_step !== undefined) {
    if (business.setup_step !== 6) return { message: "Finish guided setup before publishing." };
    const issue = await setupIssue(business.id, 6);
    if (issue) return { message: issue };
  }
  if (target === "published" && !await recordLegalConsent(client, "stylist", userId, form ?? new FormData())) {
    return { message: legalConsentMessage };
  }
  const previous = target === "published" ? "draft" : "published";
  const { data, error } = await client.from("businesses").update({ status: target, ...(visibility ? { visibility } : {}) })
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
  if (!business || business.status === "suspended") return { message: "This workspace is unavailable." };
  if (id !== null && !rowId.safeParse(id).success) return { message: "Invalid service." };

  const total = z.string().trim().regex(/^\d{1,6}(\.\d{1,2})?$/).safeParse(form.get("total"));
  const materials = price.safeParse(form.get("materials_cents") || "0");
  const minutes = readDuration(form);
  if (!total.success || !materials.success || minutes === null) return { message: "Enter a total price, valid materials cost and duration." };
  const labor = Math.round(Number(total.data) * 100) - materials.data;
  if (labor < 0) return { message: "Materials cannot cost more than the total price." };
  const variation = z.string().trim().min(1).max(65).safeParse(form.get("variation"));
  if (form.has("variation") && !variation.success) return { message: "Enter a size or length for the variation." };
  const name = String(form.get("name") ?? "");
  const input = serviceInput.safeParse({
    ...Object.fromEntries(form), name: variation.success ? `${name.trim()} · ${variation.data}` : name,
    duration_minutes: String(minutes), labor_cents: (labor / 100).toFixed(2),
    materials_cents: (materials.data / 100).toFixed(2), booking_mode: variation.success ? "request" : form.get("booking_mode") ?? "request",
  });
  if (!input.success) return invalid(input.error);
  const addonIds = [...new Set(form.getAll("addon"))];
  if (addonIds.length) {
    const ids = z.array(rowId).max(40).safeParse(addonIds);
    if (!ids.success) return { message: "Choose up to 40 eligible add-ons." };
    const result = await client.from("service_add_ons").select("id").eq("business_id", business.id).in("id", ids.data);
    if (result.data?.length !== ids.data.length) return { message: "One of those add-ons is unavailable." };
  }
  const previous = id ? await client.from("services").select("menu_details")
    .eq("id", id).eq("business_id", business.id).maybeSingle() : null;
  if (previous?.error) return { message: "Couldn't load the current service settings." };
  const existing = menuDetailsInput.safeParse(previous?.data?.menu_details).data;
  const optionGroups = optionGroupsInput.safeParse(form.getAll("group-name").flatMap((name, index) => {
    if (typeof name !== "string" || !name.trim()) return [];
    return [{
      name,
      min: Number(form.get(`group-min-${index}`)),
      max: Number(form.get(`group-max-${index}`)),
      ids: form.getAll(`group-option-${index}`),
    }];
  }));
  if (!optionGroups.success || optionGroups.data.some(group => group.ids.some(option => !addonIds.includes(option)))) {
    return { message: "Give each option group valid limits and attach its add-ons to the service." };
  }
  const details = menuDetailsInput.safeParse({
    addonIds,
    optionGroups: form.has("group-name") ? optionGroups.data : existing?.optionGroups,
    sourceCategory: existing?.sourceCategory,
    sourceServiceId: existing?.sourceServiceId,
    notes: input.data.description,
    category: form.get("category") || undefined,
    preparation: form.get("preparation") || undefined,
    bookingRestrictions: form.get("bookingRestrictions") || undefined,
    size: form.get("size") || undefined,
    length: form.get("length") || undefined,
    hair: form.get("hair") || undefined,
    addOn: form.get("addOn") ?? "",
    addOnMode: form.get("addOnMode") ?? "quote",
  });
  if (!details.success) return invalid(details.error);
  const { size, length, hair, addOn } = details.data;
  const menuDetails = size || length || hair || addOn || addonIds.length ||
    details.data.sourceServiceId || details.data.category || details.data.preparation || details.data.bookingRestrictions ? details.data : null;
  const description = menuDetails ? serviceMenuDescription(menuDetails) : input.data.description;
  if (description.length > 1200) return {
    message: "Shorten the description so the service details fit.",
    fields: { description: ["The description and service details can total up to 1,200 characters."] },
  };
  const order = z.union([z.literal(""), z.string().regex(/^[1-9]\d{0,4}$/).transform(Number).pipe(z.number().int().max(10000))])
    .safeParse(form.get("display_order") ?? "");
  if (!order.success) return { message: "Menu position must be between 1 and 10,000." };
  const service = { ...input.data, description, menu_details: menuDetails, display_order: order.data === "" ? null : order.data };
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

function readDuration(form: FormData, minimum = 5) {
  const hours = z.string().regex(/^\d{1,2}$/).safeParse(form.get("hours"));
  const minutes = z.string().regex(/^\d{1,2}$/).safeParse(form.get("minutes"));
  if (!hours.success || !minutes.success || Number(minutes.data) >= 60) return null;
  const total = Number(hours.data) * 60 + Number(minutes.data);
  return total >= minimum && total <= 1440 ? total : null;
}

export async function duplicateService(id: string): Promise<ActionState> {
  const { client } = await requireIdentity();
  const business = await getOwnBusiness();
  if (!business || business.status === "suspended" || !rowId.safeParse(id).success) return { message: "Service unavailable." };
  const { data } = await client.from("services")
    .select("name,description,duration_minutes,buffer_minutes,labor_cents,materials_cents,menu_details")
    .eq("business_id", business.id).eq("id", id).maybeSingle();
  if (!data) return { message: "Service unavailable." };
  const { error } = await client.from("services").insert({
    ...data, business_id: business.id, name: `${data.name.slice(0, 93)} (copy)`, active: false, booking_mode: "request",
  });
  if (error) return { message: "Couldn't duplicate this service." };
  revalidatePath("/pro/services");
  return { ok: true, message: "Inactive copy added to your menu." };
}

export async function bulkServices(_: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireIdentity();
  const business = await getOwnBusiness();
  const ids = z.array(rowId).min(1).max(200).safeParse([...new Set(form.getAll("selected"))]);
  if (!ids.success) return { message: "Select between 1 and 200 services." };
  if (!business || business.status === "suspended") return { message: "This workspace is unavailable." };
  const operation = z.enum(["activate", "deactivate", "duration", "buffer"]).safeParse(form.get("operation"));
  if (!operation.success) return { message: "Choose a bulk edit." };
  const minutes = readDuration(form, operation.data === "buffer" ? 0 : 5);
  if (operation.data === "duration" && minutes === null ||
      operation.data === "buffer" && (minutes === null || minutes > 180)) return { message: "Enter a valid time for this change." };
  const updates = operation.data === "duration" ? { duration_minutes: minutes! } :
    operation.data === "buffer" ? { buffer_minutes: minutes! } : { active: operation.data === "activate" };
  const { data, error } = await client.from("services").update(updates)
    .eq("business_id", business.id).in("id", ids.data).select("id");
  if (error || !data.length) return { message: "Couldn't edit these services." };
  revalidatePath("/pro", "layout");
  return { ok: true, message: `${data.length} ${data.length === 1 ? "service" : "services"} updated.` };
}

export async function saveAddOn(id: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireIdentity();
  const business = await getOwnBusiness();
  if (!business || business.status === "suspended" || (id && !rowId.safeParse(id).success)) return { message: "This workspace is unavailable." };
  const input = z.object({ name: z.string().trim().min(1).max(100), price_cents: price }).safeParse(Object.fromEntries(form));
  const minutes = readDuration(form, 0);
  if (!input.success || minutes === null) return { message: "Enter a name, valid price and duration." };
  const values = { ...input.data, duration_minutes: minutes };
  const result = id
    ? await client.from("service_add_ons").update(values).eq("business_id", business.id).eq("id", id).select("id").maybeSingle()
    : await client.from("service_add_ons").insert({ ...values, business_id: business.id }).select("id").single();
  if (result.error?.code === "23505") return { message: "You already have an add-on with that name." };
  if (!result.data || result.error) return { message: "Couldn't save the add-on." };
  revalidatePath("/pro", "layout");
  return { ok: true, message: id ? "Add-on updated across your menu." : "Add-on created. Attach it to services from their edit forms." };
}

const importRow = z.object({
  name: z.string().trim().min(1).max(100).regex(/^[^\u0000-\u001f\u007f]+$/),
  cents: z.number().int().min(0).max(9999999),
  minutes: z.number().int().min(5).max(1440),
});

export async function importServices(previous: ServiceImportState, form: FormData): Promise<ServiceImportState> {
  const { client } = await requireIdentity();
  const business = await getOwnBusiness();
  if (!business || business.status === "suspended") return { message: "This workspace is unavailable." };
  const confirmation = form.get("confirmed-services");
  if (typeof confirmation === "string") {
    let raw: unknown;
    try { raw = JSON.parse(confirmation); }
    catch { return { ...previous, message: "Preview the service file again before importing.", ok: false }; }
    const parsed = z.array(importRow).min(1).max(100).safeParse(raw);
    if (!parsed.success) return { ...previous, message: "Check the selected services before importing.", ok: false };
    const { data, error } = await client.rpc("import_service_menu", { menu: parsed.data });
    if (error) return { ...previous, message: "Couldn't import services. You can retry this preview.", ok: false };
    revalidatePath("/pro", "layout");
    const skipped = parsed.data.length - data;
    return { ok: true, message: `${data} ${data === 1 ? "service" : "services"} imported.${skipped ? ` ${skipped} already in the menu.` : ""}` };
  }
  const file = form.get("menu");
  if (!(file instanceof File) || !file.size || file.size > 75_000) return { message: "Choose a CSV file under 75 KB." };
  const source = (await file.text()).replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let fields: string[] = [];
  let value = "";
  let quoted = false;
  let closedQuote = false;
  for (let i = 0; i < source.length; i++) {
    const character = source[i];
    if (character === '"') {
      if (quoted && source[i + 1] === '"') { value += '"'; i++; }
      else if (quoted) { quoted = false; closedQuote = true; }
      else if (value === "" && !closedQuote) quoted = true;
      else return { message: "Check the quotation marks in your CSV. No services were added." };
    } else if (!quoted && (character === "," || character === "\n" || character === "\r")) {
      fields.push(value);
      value = "";
      closedQuote = false;
      if (character !== ",") {
        if (fields.some(field => field.trim())) rows.push(fields);
        fields = [];
        if (character === "\r" && source[i + 1] === "\n") i++;
      }
    } else if (closedQuote && /[^ \t]/.test(character)) {
      return { message: "Check the quotation marks in your CSV. No services were added." };
    } else if (!closedQuote) value += character;
  }
  fields.push(value);
  if (fields.some(field => field.trim())) rows.push(fields);
  const header = rows.shift()?.map(field => field.trim().toLowerCase());
  if (quoted || header?.join(",") !== "name,price,duration_minutes" || rows.length < 1 || rows.length > 100) {
    return { message: "Use the header name,price,duration_minutes and include 1 to 100 services." };
  }
  const { data: existing, error } = await client.from("services").select("name").eq("business_id", business.id);
  if (error) return { message: "Couldn't check the current menu. Try again." };
  const normalize = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
  const names = new Set(existing.map(service => normalize(service.name)));
  const preview: NonNullable<ServiceImportState["preview"]> = [];
  for (const [index, [name, amount, minutes, ...extra]] of rows.entries()) {
    const dollars = price.safeParse(amount);
    const line = importRow.safeParse({ name, cents: dollars.data, minutes: /^\d{1,4}$/.test(minutes?.trim() ?? "") ? Number(minutes) : NaN });
    if (!line.success || extra.length) return { message: `Check the name, price and duration on service row ${index + 1}. No services were added.` };
    const key = normalize(line.data.name);
    preview.push({ ...line.data, duplicate: names.has(key) });
    names.add(key);
  }
  return { message: "", preview };
}

async function setupIssue(businessId: string, step: number) {
  const { client } = await requireIdentity();
  if (step === 1 || step === 6) {
    const services = await client.from("services").select("id").eq("business_id", businessId).eq("active", true).limit(1);
    if (!services.data?.length) return "Add at least one active service before continuing.";
  }
  if (step === 2 || step === 6) {
    const weekly = await client.from("availability_rules").select("id").eq("business_id", businessId).limit(1);
    if (!weekly.data?.length) return "Save your weekly hours before continuing.";
  }
  if (step === 3 || step === 6) {
    const policies = await client.from("booking_settings").select("business_id").eq("business_id", businessId).maybeSingle();
    if (!policies.data) return "Save your booking policies before continuing.";
  }

}

export async function advanceSetup(step: number): Promise<ActionState> {
  const { client } = await requireIdentity();
  const business = await getOwnBusiness();
  if (!business || business.status !== "draft" || !Number.isInteger(step) || step < 1 || step > 5 || (business.setup_step ?? 1) !== step) {
    return { message: "Reload guided setup to continue from your saved step." };
  }
  const issue = await setupIssue(business.id, step);
  if (issue) return { message: issue };
  const update = client.from("businesses").update({ setup_step: step + 1 }).eq("id", business.id);
  const { data, error } = await (business.setup_step === null ? update.is("setup_step", null) :
    update.eq("setup_step", step)).select("id").maybeSingle();
  if (error || !data) return { message: "Couldn't save your progress. Reload and try again." };
  revalidatePath("/pro", "layout");
  redirect("/pro/setup");
}

export async function publishSetup(_: ActionState, form: FormData): Promise<ActionState> {
  const visibility = z.enum(["public", "invite_only"]).safeParse(form.get("visibility"));
  if (!visibility.success) return { message: "Choose who can open your booking page." };
  const business = await getOwnBusiness();
  if (business?.setup_step !== 6) return { message: "Finish guided setup before publishing." };
  const result = await changePublication("published", visibility.data, undefined, form);
  if (result.ok) redirect("/pro");
  return result;
}
