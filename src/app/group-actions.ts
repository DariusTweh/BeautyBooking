"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireIdentity } from "@/lib/session";
import { price, rowId, slug } from "@/lib/validation";
import { inviteToken } from "@/lib/booking-validation";
import type { Json } from "@/lib/database.types";
import type { ActionState } from "@/lib/action-state";
import { enforcePilotBooking } from "@/lib/pilot";

type GroupAction = ActionState & { invitePath?: string };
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
    const {error}=await client.rpc("group_select_service",{wanted:target,place:place.data,selected:selected.data,operation});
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
    }
  }
  if (command === "accept" || command === "reject_offer") payload.quote = text(form,"quote");
  if (command === "guest_intake") payload.body = text(form,"body");
  if (command === "invite" || command === "revoke_invite") {
    const guest = rowId.safeParse(text(form,"guest"));
    const email = z.email().max(254).safeParse(text(form,"email"));
    if (!guest.success || (command === "invite" && !email.success)) return invalid;
    payload.guest = guest.data;
    if (email.success) payload.email = email.data;
  }
  const { data,error } = await client.rpc("group_write",{command,payload});
  if (error?.code === "23P01") return { message: "That time overlaps another booking or falls outside business hours. Choose another start time." };
  if (error || !data || typeof data !== "object" || Array.isArray(data) || typeof data.id !== "string")
    return {message:"This change couldn’t be saved. Check the latest group status, dates, and guest details."};
  for (const path of ["/groups",`/groups/${data.id}`,"/pro/groups",`/pro/groups/${data.id}`,"/pro/calendar","/account"]) revalidatePath(path);
  if (command === "create" || command === "join") redirect(`/groups/${data.id}`);
  if (command === "invite") return typeof data.token === "string"
    ? { message: "Copy this private link for the guest.", ok: true, invitePath: `/groups/join/${data.token}` }
    : {message:"Generate a fresh invite to get a new private link."};
  return {message:"Group booking updated.",ok:true};
}
