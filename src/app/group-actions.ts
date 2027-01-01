"use server";

import { legalConsentMessage, recordLegalConsent } from "@/lib/legal-server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireIdentity } from "@/lib/session";
import { hasAllowedImageSignature, price, rowId, slug } from "@/lib/validation";
import { inviteToken } from "@/lib/booking-validation";
import type { Json } from "@/lib/database.types";
import type { ActionState } from "@/lib/action-state";
import { groupRequestDraft, type GroupRequestDraftState } from "@/lib/group-request-draft";
import { enforcePilotBooking } from "@/lib/pilot";

type GroupAction = ActionState & { invitePath?: string; suggested?: { name: string; startsAt: string }[] };
const commands = z.enum(["create","revise","offer","accept","reject_offer","decline","decline_changes","cancel","complete","invite","revoke_invite","join","guest_cancel","guest_intake","guest_service"]);
const localTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
const occurrence = z.enum(["first","second"]);
const text = (form: FormData,name: string) => String(form.get(name) ?? "").trim();
const list = (form: FormData,name: string) => form.getAll(name).map(value=>String(value).trim());
const invalid = { message: "Check the dates, guest details, and quote fields." };
const optionalId = z.union([rowId,z.literal("")]);
const guestInputs = z.array(z.object({id:optionalId,name:z.string().min(1).max(80),service:optionalId,intake:z.string().max(1000)})).min(1).max(12);
const integer = (min: number,max: number) => z.string().regex(/^\d{1,4}$/).transform(Number).pipe(z.number().int().min(min).max(max));
const quoteInputs = z.array(z.object({guest:rowId,labor:price,materials:price,duration:integer(5,720),buffer:integer(0,180),prep:z.string().max(1000)})).min(1).max(12);

export async function writeGroup(command: string,target: string,operation: string,_: GroupAction,form: FormData): Promise<GroupAction> {
  if (!commands.safeParse(command).success || !rowId.safeParse(operation).success) return invalid;
  const { client } = await requireIdentity();
  const payload: Record<string,Json> = { operation };
  if (command === "join") {
    if (!inviteToken.safeParse(target).success) return invalid;
    payload.token = target;
  } else if (command === "create") {
    if (!slug.safeParse(target).success) return invalid;
    payload.slug = target;
    payload.private = text(form,"private") === "true";
    const pilot = await enforcePilotBooking(client, target, payload.private === true);
    if (!pilot.ok) return { message: pilot.message };
  } else {
    if (!rowId.safeParse(target).success) return invalid;
    payload.id = target;
  }
  if (command === "guest_service") {
    const place = rowId.safeParse(text(form,"guest"));
    const selected = rowId.safeParse(text(form,"service"));
    if (!place.success || !selected.success) return invalid;
    const extras = z.array(rowId).max(12).safeParse(list(form,"extra"));
    const notes = z.string().max(1000).safeParse(text(form,"intake"));
    if (!extras.success || !notes.success) return invalid;
    const {error}=await client.rpc("group_save_service_intake",{wanted:target,place:place.data,service_id:selected.data,operation,extras:extras.data,notes:notes.data});
    if (error) return {message:"The participant’s service could not be updated."};
    revalidatePath(`/groups/${target}`);
    revalidatePath(`/pro/groups/${target}`);
    return {ok:true,message:"Service selection saved."};
  }

  if (command === "create" || command === "revise" || command === "offer") {
    const parsedStart = localTime.safeParse(text(form,"start"));
    const first = occurrence.safeParse(text(form,"startOccurrence"));
    if (!parsedStart.success || !first.success) return invalid;
    payload.start = parsedStart.data;
    payload.startOccurrence = first.data;
    if (command !== "create") {
      const revision = integer(1,9999).safeParse(text(form,"revision"));
      if (!revision.success) return invalid;
      payload.revision = revision.data;
    }
    if (command !== "offer") {
      const ready = text(form,"ready");
      const second = occurrence.safeParse(text(form,"readyOccurrence"));
      if ((ready && !localTime.safeParse(ready).success) || !second.success) return invalid;
      payload.ready = ready;
      payload.readyOccurrence = second.data;
      payload.location = text(form,"location");
      const ids = list(form,"guestId"), names = list(form,"name"), services = list(form,"service"), notes = list(form,"intake");
      const guests = guestInputs.safeParse(names.map((name,i)=>({id:ids[i], name, service:services[i], intake:notes[i]})));
      if (!guests.success) return invalid;
      payload.guests = guests.data;
      if (command === "create") {
        const title = z.string().min(1).max(100).safeParse(text(form,"title"));
        const occasion = z.enum(["wedding","birthday","family","prom","other"]).safeParse(text(form,"occasion"));
        if (!title.success || !occasion.success || guests.data.length < 2 || guests.data.length > 10) return invalid;
        payload.title = title.data;
        payload.occasion = occasion.data;
      }
    } else {
      const labor = list(form,"labor"), materials = list(form,"materials"), durations = list(form,"duration");
      const buffers = list(form,"buffer"), prep = list(form,"prep");
      const items = quoteInputs.safeParse(list(form,"guest").map((guest,i)=>({guest,labor:labor[i],materials:materials[i],
        duration:durations[i],buffer:buffers[i],prep:prep[i]})));
      const terms = z.string().min(1).max(1000).safeParse(text(form,"terms"));
      if (!terms.success || !items.success) return invalid;
      payload.items = items.data;
      payload.terms = terms.data;
      const days = list(form,"appointmentDay"), times = list(form,"appointmentTime"), occurrences = list(form,"appointmentOccurrence");
      const preview = form.get("schedule-action") === "preview";
      if (preview || days.some(Boolean) || times.some(Boolean)) {
        const schedule = items.data.map((item,index)=>({ ...item, day: days[index], time: times[index] ?? "", occurrence: occurrences[index] }));
        if (schedule.some(item => !/^\d{4}-\d{2}-\d{2}$/.test(item.day ?? "") ||
            ((!preview || item.time) && !/^\d{2}:\d{2}$/.test(item.time)) || !occurrence.safeParse(item.occurrence).success)) {
          return { message: preview ? "Choose an appointment date for each participant." : "Confirm a date and time for each participant before sending." };
        }
        const { data,error } = await client.rpc("group_schedule_quote", { wanted:target, operation,
          expected_revision:Number(payload.revision), details:schedule, terms:terms.data, publish:!preview });
        if (error?.code === "23P01") return { message: "A participant could not fit the selected day or time. Check stylist hours and surrounding appointments." };
        if (error || !data || typeof data !== "object" || Array.isArray(data)) return { message: "This schedule cannot be quoted. Review the latest request and payment status." };
        if (preview) {
          const suggested = z.array(z.object({ name:z.string(), startsAt:z.string() })).safeParse(data.schedule);
          return suggested.success ? { ok:true, message:"Review and enter the suggested times before sending the quote.", suggested:suggested.data } : invalid;
        }
        revalidatePath(`/groups/${target}`);
        revalidatePath(`/pro/groups/${target}`);
        revalidatePath("/pro/calendar");
        return { ok:true, message:"Group quote sent." };
      }
    }
  }
  if (command === "accept" && !await recordLegalConsent(client, "group", target, form)) return { message: legalConsentMessage };
  if (command === "accept" || command === "reject_offer") payload.quote = text(form,"quote");
  if (command === "guest_intake") payload.body = text(form,"body");
  if (command === "invite" || command === "revoke_invite") {
    const guest = rowId.safeParse(text(form,"guest"));
    const email = z.email().max(254).safeParse(text(form,"email"));
    if (!guest.success || (command === "invite" && !email.success)) return invalid;
    payload.guest = guest.data;
    if (email.success) payload.email = email.data;
  }
  const { data,error } = command === "invite"
    ? await client.rpc("issue_group_email_invite", { payload })
    : await client.rpc("group_write", { command, payload });
  if (error?.code === "23P01") return { message: "That time overlaps another booking or falls outside business hours. Choose another start time." };
  if (error || !data || typeof data !== "object" || Array.isArray(data) || typeof data.id !== "string")
    return {message:"This change couldn’t be saved. Check the latest group status, dates, and guest details."};
  for (const path of ["/groups",`/groups/${data.id}`,"/pro/groups",`/pro/groups/${data.id}`,"/pro/calendar","/account"]) revalidatePath(path);
  if (command === "create" || command === "join") redirect(`/groups/${data.id}`);
  if (command === "invite") return typeof data.token === "string"
    ? { message: "Invitation queued. You can also copy the private link.", ok: true, invitePath: `/groups/join/${data.token}` }
    : {message:"Generate a fresh invite to get a new private link."};
  return {message:"Group booking updated.",ok:true};
}

export async function updateGroupReference(event: string, place: string, _: ActionState, form: FormData): Promise<ActionState> {
  if (![event,place].every(id=>rowId.safeParse(id).success)) return { message:"This participant image could not be updated." };
  const {client}=await requireIdentity();
  let media: string | null = null;
  let encoded: string | null = null;
  const remove = form.get("reference-action") === "remove";
  if (!remove) {
    const file=form.get("reference");
    if (!(file instanceof File) || !file.size || file.size>204800) return { message:"Attach a PNG or JPEG up to 200 KB." };
    const bytes=new Uint8Array(await file.arrayBuffer());
    if (!hasAllowedImageSignature(file.type,bytes)) return { message:"Attach a PNG or JPEG up to 200 KB." };
    media=file.type;
    encoded=Buffer.from(bytes).toString("base64");
  }
  const {error}=await client.rpc("group_write_reference",{wanted:event,place,media,encoded});
  if (error) return { message:"The image could not be updated for this participant." };
  revalidatePath(`/groups/${event}`);
  revalidatePath(`/pro/groups/${event}`);
  return { ok:true, message:remove ? "Reference image removed." : "Private reference image saved." };
}

export async function saveGroupRequestDraft(target: string, privateLink: boolean, operation: string, initialRevision: number,
  state: GroupRequestDraftState, form: FormData): Promise<GroupRequestDraftState> {
  const revision = state.revision ?? initialRevision;
  if (!slug.safeParse(target).success || !rowId.safeParse(operation).success) return invalid;
  const submitted = text(form, "draft-action") === "submit";
  const services = list(form,"service"), notes = list(form,"intake");
  const sponsors = new Set(list(form,"sponsor"));
  const parsed = groupRequestDraft.safeParse({
    title: text(form,"title"), occasion: text(form,"occasion"), location: text(form,"location"),
    start: text(form,"start"), startOccurrence: text(form,"startOccurrence"),
    ready: text(form,"ready"), readyOccurrence: text(form,"readyOccurrence"),
    guests: list(form,"name").map((name,index)=>({
      id: "", name, service: services[index], intake: notes[index], sponsor: sponsors.has(String(index)),
    })),
  });
  if (!parsed.success) return {...invalid, revision};
  const payload = parsed.data;
  const failure = { payload, revision };
  if (submitted) {
    if (!payload.title || !payload.start || payload.guests.length < 2) {
      return { ...failure, message: "Enter an event name, a start time and at least two participants." };
    }
  }
  const submittedPayload = submitted ? { ...payload, guests: payload.guests.map((guest,index) => ({
    ...guest, name: guest.name || `Guest ${index + 1}`,
  })) } : payload;
  const { client } = await requireIdentity();
  if (submitted) {
    const pilot = await enforcePilotBooking(client,target,privateLink);
    if (!pilot.ok) return { ...failure, message: pilot.message };
  }
  const { data,error } = await client.rpc("group_write_request_draft", {
    profile_slug:target, private_link:privateLink, operation, expected:revision, details:submittedPayload, submit:submitted,
  });
  if (error?.code==="40001") return { ...failure, message: "This draft changed in another tab. Reload to open the latest version." };
  if (error || !data || typeof data!=="object" || Array.isArray(data) || typeof data.revision!=="number") {
    return { ...failure, message: submitted ? "The request could not be submitted. Check the appointment time and participant details." : "The draft could not be saved." };
  }
  revalidatePath("/groups");
  if (typeof data.submitted==="string") redirect(`/groups/${data.submitted}`);
  return { ok: true, message: "Draft saved.", revision: data.revision, payload };
}
