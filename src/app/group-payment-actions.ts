"use server";

import { legalConsentMessage, recordLegalConsent } from "@/lib/legal-server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "@/lib/action-state";
import { requireIdentity } from "@/lib/session";
import { price, rowId } from "@/lib/validation";
import { assertSandboxPlatform, sandboxConfig, stripeClient } from "@/lib/stripe-sandbox/config";
import { sandboxDb, one } from "@/lib/stripe-sandbox/store";
import { assertTestObject } from "@/lib/stripe-sandbox/config";
import { merchantForOnboarding } from "@/lib/stripe-sandbox/merchant-enrollment";
import { paymentCollectionSuspended } from "@/lib/pilot";
import { inspectSandboxMerchant } from "@/lib/stripe-sandbox/merchant";

const modes = z.enum(["organizer","guests"]);
const phases = z.enum(["deposit","balance"]);

function refreshGroupViews(id: string) {
  revalidatePath(`/groups/${id}`);
  revalidatePath(`/pro/groups/${id}`);
}
export async function changeGroupPaymentMode(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  if (!rowId.safeParse(id).success) return { message: "Invalid group booking." };
  const choice = modes.safeParse(form.get("mode"));
  if (!choice.success) return { message: "Choose who pays the deposits." };
  const { client } = await requireIdentity();
  const { error } = await client.rpc("group_payment_configure", { wanted: id, selected: choice.data });
  if (error) return { message: "The payment mode cannot be changed after checkout begins." };
  refreshGroupViews(id);
  return { ok: true, message: "Payment mode updated." };
}

export async function authorizeGroupCoverage(id: string, guest: string, _: ActionState, form: FormData): Promise<ActionState> {
  if (!rowId.safeParse(id).success || !rowId.safeParse(guest).success || form.get("coverage-consent") !== "on") {
    return { message: "Explicitly authorize this guest’s unpaid share." };
  }
  const { client } = await requireIdentity();
  const amount = String(form.get("sponsor-limit") ?? "").trim();
  const cents = amount ? price.safeParse(amount).data : null;
  if (amount && (cents == null || cents < 1 || cents > 5000)) return { message: "Enter a deposit amount up to $50.00." };
  if (!await recordLegalConsent(client, "group-payment", id, form, guest)) return { message: legalConsentMessage };
  const { error } = form.get("direct-sponsorship") === "on"
    ? await client.rpc("group_payment_sponsor", { wanted:id,place:guest,principal:cents??null,
      cover_fee:form.get("sponsor-fee")==="on",cover_balance:form.get("sponsor-balance")==="on" })
    : await client.rpc("group_payment_cover", { wanted: id, place: guest, enabled: true });
  if (error) return { message: "This place is no longer available for voluntary coverage." };
  refreshGroupViews(id);
  return { ok: true, message: "Sponsorship saved. Review the amount in Checkout." };
}

export async function authorizeGroupBalance(id: string, guest: string, _: ActionState, form: FormData): Promise<ActionState> {
  void _;
  if (!rowId.safeParse(id).success || !rowId.safeParse(guest).success || form.get("balance-consent") !== "on") {
    return { message: "Explicitly authorize this participant’s balance sponsorship." };
  }
  const amount = String(form.get("balance-limit") ?? "").trim();
  const cents = price.safeParse(amount).data;
  if (cents == null || cents < 0.5 || cents > 10000) return { message: "Enter an authorized balance amount from $0.50 to $10,000.00." };
  const { client } = await requireIdentity();
  if (!await recordLegalConsent(client, "group-payment", id, form, guest, "balance-sponsorship")) {
    return { message: legalConsentMessage };
  }
  const { error } = await client.rpc("group_payment_balance_sponsor", {
    wanted: id, place: guest, cents, enabled: true,
  });
  if (error) return { message: "A separate balance sponsorship could not be authorized. Check for an active checkout." };
  refreshGroupViews(id);
  return { ok: true, message: "Separate balance sponsorship authorized. The exact amount will be confirmed in Checkout." };
}

export async function attestGroupAuthority(id: string, guest: string, _: ActionState, form: FormData): Promise<ActionState> {
  const authority = z.enum(["self","organizer_managed","guardian"]).safeParse(form.get("authority"));
  if (!authority.success || form.get("authority-consent")!=="on" || !rowId.safeParse(id).success ||
      !rowId.safeParse(guest).success) return { message: "Confirm your authority for this participant." };
  const {client}=await requireIdentity();
  if (!await recordLegalConsent(client, "guardian", id, form, guest, authority.data)) return { message: legalConsentMessage };
  const {error}=await client.rpc("group_payment_attest",{wanted:id,place:guest,authority:authority.data});
  if (error) return {message:"This participant’s authority could not be recorded."};
  refreshGroupViews(id);
  return {ok:true,message:"Participant authority recorded."};
}

export async function acceptGroupPlace(id: string, quote: string, guest: string, _: ActionState, form: FormData): Promise<ActionState> {
  if (form.get("place-consent")!=="on" || [id,quote,guest].some(value=>!rowId.safeParse(value).success)) {
    return {message:"Confirm the participant’s quote and cancellation terms."};
  }
  const {client}=await requireIdentity();
  if (!await recordLegalConsent(client, "group", id, form, guest)) return { message: legalConsentMessage };
  const {error}=await client.rpc("group_payment_consent",{wanted:id,quote,place:guest});
  if (error) return {message:"This quote or participant’s authority has changed."};
  refreshGroupViews(id);
  return {ok:true,message:"Participant quote accepted."};
}

export async function completeGroupGuest(id: string, guest: string, _: ActionState): Promise<ActionState> {
  void _;
  if (!rowId.safeParse(id).success || !rowId.safeParse(guest).success) return { message: "Invalid group place." };
  const { client } = await requireIdentity();
  const { error } = await client.rpc("group_payment_complete", { wanted: id, place: guest });
  if (error) return { message: "This appointment cannot be completed yet." };
  refreshGroupViews(id);
  return { ok: true, message: "Guest appointment marked complete." };
}

export async function cancelRepresentedGroupPlace(id: string, guest: string, _: ActionState, form: FormData): Promise<ActionState> {
  if (!rowId.safeParse(id).success || !rowId.safeParse(guest).success || form.get("confirm-cancellation") !== "on") {
    return { message: "Confirm the participant’s cancellation." };
  }
  const { client } = await requireIdentity();
  const { error } = await client.rpc("group_cancel_represented_place", { wanted: id, place: guest });
  if (error) return { message: "This participant cannot be cancelled through this action." };
  refreshGroupViews(id);
  return { ok: true, message: "Participant cancelled. Any eligible refund goes to the original payer after review." };
}

export async function proposePaidGroupAmendment(id: string, operation: string, _: ActionState, form: FormData): Promise<ActionState> {
  const input = z.object({
    place: rowId,
    cents: price,
    minutes: z.coerce.number().int().min(5).max(720),
    start: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
    occurrence: z.enum(["first", "second"]),
    reason: z.string().trim().min(1).max(1000),
  }).safeParse({ place: form.get("place"), cents: form.get("price"), minutes: form.get("minutes"),
    start: form.get("start"), occurrence: form.get("startOccurrence"), reason: form.get("reason") });
  if (![id, operation].every(value => rowId.safeParse(value).success) || !input.success) {
    return { message: "Enter the revised price, duration, appointment time and reason." };
  }
  const { place, cents, minutes, start, occurrence, reason } = input.data;
  const { client } = await requireIdentity();
  const { error } = await client.rpc("group_propose_paid_amendment", { wanted: id, place, operation, cents, minutes,
    proposed_start: start, which_occurrence: occurrence, explanation: reason });
  if (error) return { message: "The change could not be proposed. Check the appointment and any pending change." };
  refreshGroupViews(id);
  return { ok: true, message: "Proposal sent for participant review." };
}

export async function decidePaidGroupAmendment(id: string, proposal: string, _: ActionState, form: FormData): Promise<ActionState> {
  const decision = form.get("decision");
  if (![id, proposal].every(value => rowId.safeParse(value).success) || (decision !== "accept" && decision !== "decline")) {
    return { message: "Choose whether to accept or decline the proposed terms." };
  }
  const { client } = await requireIdentity();
  const { error } = await client.rpc("group_decide_paid_amendment", { wanted: id, proposal, accept: decision === "accept" });
  if (error) return { message: "You cannot review this proposal or the original appointment has changed." };
  refreshGroupViews(id);
  return { ok: true, message: "Your decision was recorded." };
}

export async function recordGroupExternal(id: string, guest: string, action: "report" | "confirm" | "contest", _: ActionState): Promise<ActionState> {
  void _;
  if (!rowId.safeParse(id).success || !rowId.safeParse(guest).success) return { message: "Invalid group place." };
  const { client } = await requireIdentity();
  const { error } = await client.rpc("group_payment_external", { wanted: id, place: guest, action });
  if (error) return { message: "This external payment action is unavailable or requires review." };
  refreshGroupViews(id);
  return { ok: true, message: action === "report" ? "External payment reported. Organizer confirmation is required." :
    action === "confirm" ? "External balance confirmed. No Stripe charge was made." : "External payment contested for support review." };
}

export async function openGroupCheckout(id: string, phase: string, _: ActionState, form: FormData): Promise<ActionState> {
  const installment = phases.safeParse(phase);
  if (!rowId.safeParse(id).success || !installment.success || form.get("sandbox-consent") !== "on") {
    return { message: "Confirm the sandbox installment before continuing." };
  }
  const { client, userId } = await requireIdentity();
  if (paymentCollectionSuspended()) return { message: "Payment collection is temporarily suspended by support." };
  const config = sandboxConfig();
  if (!config || (config.hosted && !config.direct && !config.hostedBusiness)) return { message: "Stripe sandbox is unavailable." };
  if (!await recordLegalConsent(client, "group-payment", id, form)) return { message: legalConsentMessage };
  let destination: string;
  try {
    const stripe = stripeClient(config);
    await assertSandboxPlatform(stripe, config);
    const { data, error } = await client.rpc("group_payment_prepare", { wanted: id, installment: installment.data });
    if (error || !data || typeof data !== "object" || Array.isArray(data) || typeof data.id !== "string") throw new Error();
    destination = await sandboxDb(config, async (db) => {
      const row = await one<{ id: string; event_id: string; payer_id: string; cents: number; expires_at: Date;
        created_at: Date; session_id: string | null; state: string; merchant_account_id: string | null; business_id: string }>(db,
        `select ck.*,q.merchant_account_id,e.business_id from group_pay.checkouts ck
          join group_ops.quotes q on q.id=ck.quote_id join group_ops.events e on e.id=ck.event_id
          where ck.id=$1 and ck.payer_id=$2`, [data.id, userId]);
      if (!row || row.event_id !== id || row.expires_at.getTime()<=Date.now() || !["creating","open"].includes(row.state)) throw new Error();
      const merchant = row.merchant_account_id;
      if (config.hosted && !merchant) throw new Error("Hosted group Checkout requires an approved merchant.");
      if (merchant && ((await merchantForOnboarding(db, config, row.business_id))?.account_id !== merchant ||
          !(await inspectSandboxMerchant(stripe, merchant)).ready)) throw new Error("The group merchant is unavailable.");
      const scope = merchant ? { stripeAccount: merchant } : undefined;
      const lines = await db.query<{ phase: string; cents: number; booking_fee_cents: number }>(
        "select phase,cents,booking_fee_cents from group_pay.checkout_lines where checkout_id=$1 order by guest_id nulls first,phase", [row.id]);
      const fee = lines.rows.reduce((sum, line) => sum + line.booking_fee_cents, 0);
      if (lines.rows.reduce((sum, line) => sum + line.cents, fee) !== row.cents ||
          (fee > 0 && (!merchant || installment.data !== "deposit"))) throw new Error();
      const lineItems = lines.rows.filter(line => line.cents > 0).map(line => ({
        price_data: { currency: "usd", product_data: { name: line.phase === "protection" ? "Group protection fee" :
          line.phase === "deposit" ? "Group service deposit" : "Group service balance" }, unit_amount: line.cents }, quantity: 1,
      }));
      if (fee) lineItems.push({ price_data: { currency: "usd", product_data: { name: "Allocated group booking fee" }, unit_amount: fee }, quantity: 1 });
      const session = row.session_id ? await stripe.checkout.sessions.retrieve(row.session_id, {}, scope) : await stripe.checkout.sessions.create({
        mode: "payment", currency: "usd", allowed_payment_method_types: ["card"],
        line_items: lineItems,
        client_reference_id: row.id,
        metadata: { e2_checkout: row.id },
        ...(merchant ? { integration_identifier: "favored-group-sandbox-qtdmavkx" } : {}),
        payment_intent_data: { metadata: { e2_checkout: row.id },
          ...(merchant ? (fee ? { application_fee_amount: fee } : {}) : { transfer_group: `group_${id}` }) },
        expires_at: Math.floor(row.created_at.getTime()/1000)+61*60,
        success_url: `${config.origin}/groups/${id}?sandbox=review`,
        cancel_url: `${config.origin}/groups/${id}?sandbox=cancelled`,
        custom_text: { submit: { message: "Stripe sandbox only. Use a test card; no real money moves." } },
      }, { ...scope, idempotencyKey: `e2-checkout:${row.id}` });
      assertTestObject(session);
      if (!session.id.startsWith("cs_test_") || session.client_reference_id !== row.id ||
        session.metadata?.e2_checkout !== row.id || session.amount_total !== row.cents || session.currency !== "usd") throw new Error();
      const bound = await db.query("update group_pay.checkouts set session_id=$2,state='open' where id=$1 and (session_id is null or session_id=$2) and state in ('creating','open')", [row.id,session.id]);
      if (!bound.rowCount) throw new Error();
      if (session.status!=="open" || !session.url || new URL(session.url).origin!=="https://checkout.stripe.com") throw new Error();
      return session.url;
    });
  } catch {
    return { message: "Sandbox checkout could not open. Refresh the payment status and try again." };
  }
  redirect(destination);
}
