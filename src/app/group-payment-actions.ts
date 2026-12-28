"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "@/lib/action-state";
import { requireIdentity } from "@/lib/session";
import { price, rowId } from "@/lib/validation";
import { assertSandboxPlatform, sandboxConfig, stripeClient } from "@/lib/stripe-sandbox/config";
import { sandboxDb, one } from "@/lib/stripe-sandbox/store";
import { assertTestObject } from "@/lib/stripe-sandbox/config";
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
  const { error } = form.get("direct-sponsorship") === "on"
    ? await client.rpc("group_payment_sponsor", { wanted:id,place:guest,principal:cents??null,
      cover_fee:form.get("sponsor-fee")==="on",cover_balance:form.get("sponsor-balance")==="on" })
    : await client.rpc("group_payment_cover", { wanted: id, place: guest, enabled: true });
  if (error) return { message: "This place is no longer available for voluntary coverage." };
  refreshGroupViews(id);
  return { ok: true, message: "Sponsorship saved. Review the amount in Checkout." };
}

export async function attestGroupAuthority(id: string, guest: string, _: ActionState, form: FormData): Promise<ActionState> {
  const authority = z.enum(["self","organizer_managed","guardian"]).safeParse(form.get("authority"));
  if (!authority.success || form.get("authority-consent")!=="on" || !rowId.safeParse(id).success ||
      !rowId.safeParse(guest).success) return { message: "Confirm your authority for this participant." };
  const {client}=await requireIdentity();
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
  if (!config) return { message: "Stripe sandbox is unavailable." };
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
      if (merchant && (config.direct?.account !== merchant || !config.direct.businesses.includes(row.business_id) ||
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
