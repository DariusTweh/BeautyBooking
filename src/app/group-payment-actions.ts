"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "@/lib/action-state";
import { requireIdentity } from "@/lib/session";
import { rowId } from "@/lib/validation";
import { assertSandboxPlatform, sandboxConfig, stripeClient } from "@/lib/stripe-sandbox/config";
import { sandboxDb, one } from "@/lib/stripe-sandbox/store";
import { assertTestObject } from "@/lib/stripe-sandbox/config";
import { paymentCollectionSuspended } from "@/lib/pilot";

const modes = z.enum(["organizer","guests"]);
const phases = z.enum(["deposit","balance"]);

export async function changeGroupPaymentMode(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  if (!rowId.safeParse(id).success) return { message: "Invalid group booking." };
  const choice = modes.safeParse(form.get("mode"));
  if (!choice.success) return { message: "Choose who pays the deposits." };
  const { client } = await requireIdentity();
  const { error } = await client.rpc("group_payment_configure", { wanted: id, selected: choice.data });
  if (error) return { message: "The payment mode cannot be changed after checkout begins." };
  revalidatePath(`/groups/${id}`);
  return { ok: true, message: "Payment mode updated." };
}

export async function authorizeGroupCoverage(id: string, guest: string, _: ActionState, form: FormData): Promise<ActionState> {
  if (!rowId.safeParse(id).success || !rowId.safeParse(guest).success || form.get("coverage-consent") !== "on") {
    return { message: "Explicitly authorize this guest’s unpaid share." };
  }
  const { client } = await requireIdentity();
  const { error } = await client.rpc("group_payment_cover", { wanted: id, place: guest, enabled: true });
  if (error) return { message: "This place is no longer available for voluntary coverage." };
  revalidatePath(`/groups/${id}`);
  return { ok: true, message: "You may now pay this guest’s unpaid share. No charge was made." };
}

export async function completeGroupGuest(id: string, guest: string, _: ActionState): Promise<ActionState> {
  void _;
  if (!rowId.safeParse(id).success || !rowId.safeParse(guest).success) return { message: "Invalid group place." };
  const { client } = await requireIdentity();
  const { error } = await client.rpc("group_payment_complete", { wanted: id, place: guest });
  if (error) return { message: "This appointment cannot be completed yet." };
  revalidatePath(`/groups/${id}`);
  return { ok: true, message: "Guest appointment marked complete." };
}

export async function recordGroupExternal(id: string, guest: string, action: "report" | "confirm" | "contest", _: ActionState): Promise<ActionState> {
  void _;
  if (!rowId.safeParse(id).success || !rowId.safeParse(guest).success) return { message: "Invalid group place." };
  const { client } = await requireIdentity();
  const { error } = await client.rpc("group_payment_external", { wanted: id, place: guest, action });
  if (error) return { message: "This external payment action is unavailable or requires review." };
  revalidatePath(`/groups/${id}`);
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
      const row = await one<{ id: string; event_id: string; payer_id: string; cents: number; expires_at: Date; session_id: string | null; state: string }>(db,
        "select * from group_pay.checkouts where id=$1 and payer_id=$2", [data.id, userId]);
      if (!row || row.event_id !== id || row.expires_at.getTime()<=Date.now() || !["creating","open"].includes(row.state)) throw new Error();
      const lines = await db.query<{ phase: string; cents: number }>("select phase,cents from group_pay.checkout_lines where checkout_id=$1", [row.id]);
      if (lines.rows.reduce((sum, line) => sum + line.cents, 0) !== row.cents) throw new Error();
      const session = row.session_id ? await stripe.checkout.sessions.retrieve(row.session_id) : await stripe.checkout.sessions.create({
        mode: "payment", currency: "usd", allowed_payment_method_types: ["card"],
        line_items: lines.rows.map(line => ({
          price_data: { currency: "usd", product_data: { name: line.phase === "protection" ? "One group protection fee" :
            line.phase === "deposit" ? "Group service deposit" : "Group service balance" }, unit_amount: line.cents }, quantity: 1,
        })),
        client_reference_id: row.id,
        metadata: { e2_checkout: row.id },
        payment_intent_data: { metadata: { e2_checkout: row.id }, transfer_group: `group_${id}` },
        expires_at: Math.floor(Date.now()/1000)+31*60,
        success_url: `${config.origin}/groups/${id}?sandbox=review`,
        cancel_url: `${config.origin}/groups/${id}?sandbox=cancelled`,
        custom_text: { submit: { message: "Stripe sandbox only. Use a test card; no real money moves." } },
      }, { idempotencyKey: `e2-checkout:${row.id}` });
      assertTestObject(session);
      if (!session.id.startsWith("cs_test_") || session.client_reference_id !== row.id ||
        session.metadata?.e2_checkout !== row.id || session.amount_total !== row.cents || session.currency !== "usd") throw new Error();
      await db.query("update group_pay.checkouts set session_id=$2,state='open' where id=$1 and (session_id is null or session_id=$2) and state in ('creating','open')", [row.id,session.id]);
      if (session.status!=="open" || !session.url || new URL(session.url).origin!=="https://checkout.stripe.com") throw new Error();
      return session.url;
    });
  } catch {
    return { message: "Sandbox checkout could not open. Refresh the payment status and try again." };
  }
  redirect(destination);
}
