"use server";

import { balanceMethod } from "@/lib/appointment-invoice";

import { legalConsentMessage, recordLegalConsent } from "@/lib/legal-server";
import { wakeBookingWorkers } from "@/lib/booking-background";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { invalid, type ActionState } from "@/lib/action-state";
import { bookingAddOnId, bookingInput, inviteToken, quoteInput, transitionInput } from "@/lib/booking-validation";
import { bookingAddOns } from "@/lib/booking-add-ons";
import { requestedAddOnNote } from "@/lib/booking-add-on-note";
import { requireIdentity } from "@/lib/session";
import { rowId, slug } from "@/lib/validation";
import { duration, money } from "@/lib/format";
import { enforcePilotBooking, paymentCollectionSuspended } from "@/lib/pilot";
import { assertSandboxPlatform, sandboxConfig, stripeClient } from "@/lib/stripe-sandbox/config";
import { ensureCheckout } from "@/lib/stripe-sandbox/checkout";
import { resolveInstantMerchant } from "@/lib/stripe-sandbox/instant-merchant";
import { inspectSandboxMerchant } from "@/lib/stripe-sandbox/merchant";
import { atomic, one, sandboxDb } from "@/lib/stripe-sandbox/store";

const emptyId = "00000000-0000-0000-0000-000000000000";
const unavailable = "This time is no longer available. Refresh the times and choose another.";

function refreshBooking(id: string) {
  revalidatePath(`/bookings/${id}`);
  revalidatePath(`/pro/calendar/${id}`);
  revalidatePath(`/pro/appointments/${id}`);
  revalidatePath("/pro/calendar");
  revalidatePath("/pro");
  revalidatePath("/pro/requests");
  revalidatePath("/pro/clients");
  revalidatePath("/account");
}

export async function makeBookingRequest(
  pageSlug: string, serviceId: string, requestKey: string, privateLink: boolean, _: ActionState, form: FormData,
): Promise<ActionState> {
  const { client } = await requireIdentity();
  if (!slug.safeParse(pageSlug).success || !rowId.safeParse(serviceId).success || !rowId.safeParse(requestKey).success) {
    return { message: "This booking page is unavailable." };
  }
  const parsed = bookingInput.safeParse(Object.fromEntries(form));
  if (!parsed.success) return invalid(parsed.error);
  const pilot = await enforcePilotBooking(client, pageSlug, privateLink);
  if (!pilot.ok) return { message: pilot.message };
  let intake = parsed.data.intake;
  const extras = [...new Set(form.getAll("extra"))];
  if (extras.length) {
    if (extras.length > 6 || extras.some(extra => !bookingAddOnId.safeParse(extra).success)) {
      return { message: "Review the available add-ons before sending this request." };
    }
    const menu = await client.rpc("booking_menu", { wanted_slug: pageSlug, private_link: privateLink });
    const service = menu.data?.find(item => item.service_id === serviceId);
    const selected = service ? bookingAddOns(service.description).filter(option => extras.includes(option.id)) : [];
    if (selected.length !== extras.length) return { message: "The service add-ons have changed. Go back and choose from the current list." };
    intake = [requestedAddOnNote(selected.map(option => option.name)), intake].filter(Boolean).join("\n\n");
    if (intake.length > 1200) return { message: "Shorten your notes so the add-ons and notes fit in the request." };
  }
  const addons = [...new Set(form.getAll("addon").map(String))];
  if (addons.length) {
    if (addons.length > 12 || addons.some(id => !rowId.safeParse(id).success)) return { message: "Choose available add-ons." };
    const result = await client.rpc("booking_menu_add_ons", {
      wanted_slug: pageSlug, wanted_service: serviceId, private_link: privateLink,
    });
    const selected = result.data?.filter(item => addons.includes(item.id)) ?? [];
    if (result.error || selected.length !== addons.length) return { message: "An add-on changed. Refresh the menu and try again." };
    const summary = selected.map(item => `${item.name} (${money(item.price_cents)}, +${duration(item.duration_minutes)})`).join("; ");
    intake = [`Requested add-ons: ${summary}`, intake].filter(Boolean).join("\n\n");
    if (intake.length > 1200) return { message: "Shorten your notes or select fewer add-ons." };
  }
  const request = {
    request_key: requestKey, wanted_slug: pageSlug, wanted_service: serviceId, private_link: privateLink,
    starts: parsed.data.starts, intake_notes: intake, add_ons: addons,
  };
  const forMinor = form.get("booking-for") === "minor";
  const appointmentName = String(form.get("appointment-name") ?? "").trim();
  const ageBand = String(form.get("age-band") ?? "");
  if (forMinor && (!appointmentName || appointmentName.length > 60 ||
      !["under-6", "6-12", "13-17"].includes(ageBand) || form.get("guardian-attested") !== "on")) {
    return { message: "Enter the appointment name and age range, then confirm your authority." };
  }
  const { data, error } = forMinor
    ? await client.rpc("favored_v1_guardian_request", {
      ...request, appointment_name: appointmentName, age_band: ageBand, guardian_attested: true,
    })
    : await client.rpc("booking_request_create_priced", request);
  if (error?.code === "0A000") return { message: "Instant checkout is unavailable for this service." };
  if (error?.code === "23P01" || error?.code === "22023") return { message: unavailable };
  if (!data || error) return { message: error?.code === "42501"
    ? "You can’t request this appointment with this account or invitation." : "Couldn't send the request." };
  wakeBookingWorkers();
  refreshBooking(data);
  redirect(`/bookings/${data}`);
}

export async function startInstantBooking(
  pageSlug: string, serviceId: string, requestKey: string, privateLink: boolean, _: ActionState, form: FormData,
): Promise<ActionState> {
  const { client,userId } = await requireIdentity();
  if (form.get("booking-for") === "minor") return { message: "Choose a service with professional approval to book for a minor." };
  if (privateLink || paymentCollectionSuspended() || !slug.safeParse(pageSlug).success ||
      ![serviceId,requestKey].every(value=>rowId.safeParse(value).success)) return {message:"Instant checkout is unavailable."};
  const parsed = bookingInput.safeParse(Object.fromEntries(form));
  const expected = [form.get("expected-total"),form.get("expected-minutes")];
  const additions = form.getAll("addon").map(String);
  const terms = form.get("instant-terms");
  const methods = form.getAll("balance-method");
  if (!methods.length || methods.length>6 || !methods.every(method=>balanceMethod.safeParse(method).success)) {
    return { message: "Refresh to review the accepted balance payment methods." };
  }
  if (!parsed.success || form.get("instant-consent")!=="on" || typeof terms!=="string" || !terms || terms.length>1000 ||
      !expected.every(value=>typeof value==="string" && /^\d{1,8}$/.test(value)) || form.getAll("extra").length>0 ||
      additions.length>12 || new Set(additions).size!==additions.length || !additions.every(value=>rowId.safeParse(value).success)) {
    return {message:"Review the service, time and cancellation terms before paying."};
  }
  const pilot = await enforcePilotBooking(client,pageSlug,false);
  if (!pilot.ok) return {message:pilot.message};
  if (!await recordLegalConsent(client, "instant", requestKey, form)) return { message: legalConsentMessage };
  let destination: string;
  try {
    const config = sandboxConfig();
    if (!config) return {message:"Instant sandbox checkout is unavailable."};
    const stripe = stripeClient(config);
    await assertSandboxPlatform(stripe, config);
    destination = await sandboxDb(config, async db => {
      const resolved = await resolveInstantMerchant(db, config, pageSlug, serviceId);
      if (!resolved || resolved.terms !== terms) throw new Error("The reviewed booking terms changed.");
      const merchant = resolved.account;
      if (!(await inspectSandboxMerchant(stripe, merchant)).ready) {
        throw new Error("The stylist has not completed Stripe verification.");
      }
      const quote = await atomic(db,async () => {
        const result = await one<{ id: string }>(db,
        "select stripe_sandbox.reserve_instant($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as id",
        [userId,requestKey,pageSlug,serviceId,parsed.data.starts,additions,Number(expected[0]),Number(expected[1]),terms,merchant,parsed.data.intake]);
        if (!result?.id) throw new Error("The instant quote is unavailable.");
        const reviewed=await one<{versions:string}>(db,"select stripe_sandbox.instant_policy_versions($1,$2) as versions",[result.id,userId]);
        if (!reviewed || reviewed.versions!==form.get("policy-versions")) throw new Error("The reviewed policy changed.");
        return result;
      });
      return ensureCheckout(db,stripe,config,userId,requestKey,quote.id,"deposit",undefined,methods.map(String));
    });
  } catch (error) {
    if ((error as {code?:string}).code==="23P01") return {message:unavailable};
    return {message:"Instant checkout could not open. Refresh to review the current price, time and terms."};
  }
  refreshBooking(requestKey);
  redirect(destination);
}

export async function offerBookingQuote(id: string, operationId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const { client } = await requireIdentity();
  if (!rowId.safeParse(id).success || !rowId.safeParse(operationId).success) return { message: "This booking is unavailable." };
  const parsed = quoteInput.safeParse(Object.fromEntries(form));
  if (!parsed.success) return invalid(parsed.error);
  const addition = rowId.safeParse(form.get("amendment-addon")).data;
  const { data, error } = addition ? await client.rpc("favored_reschedule_amendment", {
    wanted: id, operation: operationId, starts: parsed.data.starts, addition,
  }) : await client.rpc("booking_quote_offer", {
    wanted: id, operation: operationId, starts: parsed.data.starts, minutes: parsed.data.duration,
    labor: parsed.data.labor, materials: parsed.data.materials, disclose_address: parsed.data.share === "on",
  });
  if (error?.code === "23P01") return { message: unavailable };
  if (error?.code === "22023") return { message: error.message };
  if (error) return { message: "Couldn't send the quote." };
  wakeBookingWorkers();
  refreshBooking(id);
  return data ? { ok: true, message: "Quote sent. The customer must accept before the hold expires." }
    : { message: "The request or hold expired. The customer can send a new request." };
}

export async function acceptBookingQuote(id: string, quote: string, _: ActionState, form: FormData): Promise<ActionState> {
  if (form.get("quote-consent")!=="on") return {message:"Accept the terms shown with this quote."};
  const { client } = await requireIdentity();
  if (!rowId.safeParse(id).success || !rowId.safeParse(quote).success) return { message: "This quote is unavailable." };
  if (!await recordLegalConsent(client, "individual", id, form)) return { message: legalConsentMessage };
  const amendment = await client.rpc("favored_reschedule_amendment", { wanted: id, booking_quote: quote });
  if (amendment.error) return { message: "Couldn't review this appointment offer." };
  const line = amendment.data && typeof amendment.data === "object" && !Array.isArray(amendment.data) ? amendment.data.id : null;
  if (typeof line === "string") {
    if (form.get("amendment-consent") !== "on") return { message: "Confirm the revised price and replacement time." };
    const { error } = await client.rpc("favored_update_invoice", { wanted: id, operation: quote, command: "approve", payload: { target: line } });
    if (error) return { message: "Couldn't confirm the amendment. Your original appointment remains confirmed." };
    wakeBookingWorkers();
    refreshBooking(id);
    return { ok: true, message: "New appointment time and price confirmed." };
  }
  const { data, error } = await client.rpc("booking_quote_accept", { wanted: id, version_id: quote });
  if (error) return { message: "Couldn't confirm this appointment." };
  wakeBookingWorkers();
  refreshBooking(id);
  return data ? { ok: true, message: "Appointment confirmed." } : { message: "This quote was replaced or the hold expired." };
}

export async function changeBooking(
  id: string, operation: string, versionId: string | undefined, _: ActionState, form: FormData,
): Promise<ActionState> {
  const { client } = await requireIdentity();
  const parsed = transitionInput.safeParse(operation);
  const reason = form.get("reason") ?? "";
  if (!rowId.safeParse(id).success || !parsed.success || typeof reason !== "string" || reason.trim().length > 500 ||
      (versionId !== undefined && !rowId.safeParse(versionId).success)) {
    return { message: "Check the booking and reason, then try again." };
  }
  const { data, error } = await client.rpc("booking_transition", {
    wanted: id, operation: parsed.data, reason: reason.trim(), version_id: versionId ?? emptyId,
  });
  if (error) return { message: "This action is unavailable." };
  if (["cancel", "complete", "no_show", "decline"].includes(parsed.data)) {
    wakeBookingWorkers(["cancel", "complete", "no_show"].includes(parsed.data));
  }
  refreshBooking(id);
  const done = {
    cancel: ["cancelled_professional", "cancelled_customer"], decline: ["declined"],
    start: ["in_progress"], complete: ["completed"], no_show: ["no_show"],
    refresh: [data], reject_alternate: ["confirmed"],
  }[parsed.data].some((status) => status === data);
  return done ? { ok: true, message: "Booking updated." } : { message: "The booking has changed. Check its current status." };
}

export async function openInvitation(token: string): Promise<ActionState> {
  const { client } = await requireIdentity();
  if (!inviteToken.safeParse(token).success) return { message: "This invitation is unavailable." };
  const { data, error } = await client.rpc("booking_invite_redeem", { token });
  if (error || !data) return { message: "This invitation is unavailable. Ask your professional for a new link." };
  redirect(`/book/private/${data}`);
}
