import { money } from "@/lib/format";
import { sandboxConfig } from "@/lib/stripe-sandbox/config";
import { one, sandboxDb } from "@/lib/stripe-sandbox/store";
import type { Tables } from "@/lib/database.types";
import { SandboxCheckoutForm } from "./sandbox-checkout-form";

type Request = Tables<"booking_requests">;
type Quote = Tables<"booking_quotes">;

export async function loadSandboxBooking(request: Request, pending?: Quote, accepted?: Quote) {
  const config = sandboxConfig();
  if (!config) return null;
  return sandboxDb(config, async (db) => {
    const seller = await one<{ active: boolean; paused_reason: string | null }>(
      db, "select active,paused_reason from stripe_sandbox.sellers where business_id=$1", [request.business_id],
    );
    const history = (await db.query<{ quote_id: string; phase: string; disposition: string; gross: number; external_refunded: number;
      refund_status: string | null; balance_due: number; checkout_status: string }>(`select s.quote_id,c.phase,c.disposition,c.gross,c.external_refunded,
      (select f.status from stripe_sandbox.refunds f where f.charge_id=c.id order by (f.status='succeeded') desc, f.id desc limit 1) refund_status,
      s.labor+s.materials-s.deposit as balance_due,ck.status checkout_status from stripe_sandbox.charges c
      join stripe_sandbox.checkouts ck on ck.id=c.checkout_id join stripe_sandbox.snapshots s on s.id=ck.snapshot_id
      where s.booking_id=$1 and s.customer_id=$2 and s.business_id=$3 order by c.recorded_at`,
    [request.id, request.customer_id, request.business_id])).rows;
    const selected = pending ? await one(db, "select 1 from stripe_sandbox.snapshots where booking_id=$1 and quote_id=$2", [request.id, pending.id]) : null;
    const recoverySnapshot = accepted ? await one(db, "select 1 from stripe_sandbox.snapshots where booking_id=$1 and quote_id=$2", [request.id, accepted.id]) : null;
    const paymentRequired = !!seller?.active && !seller.paused_reason;
    if (!seller && !history.length && !selected && !recoverySnapshot && !pending) return null;
    return {
      enrolled: paymentRequired,
      paymentRequired,
      checkoutStarted: !!selected || !!recoverySnapshot,
      recoveryEligible: paymentRequired && request.status === "confirmed" && !!accepted && !recoverySnapshot && !history.some(item => item.phase === "deposit"),
      history,
    };
  });
}

export function SandboxBookingPanel({ request, offer, accepted, state, professional }: {
  request: Request; offer?: Quote; accepted?: Quote; state: NonNullable<Awaited<ReturnType<typeof loadSandboxBooking>>>; professional: boolean;
}) {
  const captured = state.history.find((item) => item.phase === "deposit" && item.disposition === "accepted");
  const balancePaid = state.history.some((item) => item.phase === "balance" && item.disposition === "accepted");
  const showDeposit = !professional && state.paymentRequired && offer && request.status === "awaiting_confirmation";
  const showBalance = !professional && state.enrolled && !balancePaid && captured && captured.balance_due >= 50 && request.status === "completed";
  const showRecovery = !professional && state.recoveryEligible && !!accepted;
  if (!showDeposit && !showBalance && !showRecovery && !state.history.length && !state.checkoutStarted && state.enrolled) return null;
  const paymentQuote = offer ?? accepted;
  const total = (paymentQuote?.labor_cents ?? 0) + (paymentQuote?.materials_cents ?? 0);
  const deposit = total > 5000 && total < 5050 ? total - 50 : Math.min(5000, total);
  const remaining = Math.max(total - deposit, 0);
  return <section className="panel stack" aria-labelledby="sandbox-booking-title">
    <h2 id="sandbox-booking-title">{state.paymentRequired ? "Stripe sandbox payments" : "Scheduling-only booking"}</h2>
    <p>Test funds only. Payment status updates after Stripe’s signed event is reconciled by the protected worker.</p>
    {!professional && offer && <div className="booking-summary stack">
      <strong>Payment breakdown before confirmation</strong>
      <p>Service price · {money(total)}</p>
      <p>Deposit due now · {money(deposit)}</p>
      <p>One booking protection fee · {money(299)}</p>
      <p>Remaining service balance after completion · {money(remaining)}</p>
    </div>}
    {!state.paymentRequired && !state.history.length && <p role="status">Scheduling-only booking. No payment is collected unless the professional enables sandbox payment-required bookings.</p>}
    {state.history.map((item, index) => <p key={index}>
      {item.phase === "deposit" ? "Deposit and protection" : "Service balance"} · {money(item.gross)} ·{" "}
      {item.external_refunded ? `${money(item.external_refunded)} refunded`
        : item.refund_status ? `Refund ${item.refund_status}`
        : item.disposition === "accepted" ? "Captured in sandbox" : "Reconciliation required"}
      {item.checkout_status === "open" && item.disposition !== "accepted" && " · Awaiting payment verification"}
    </p>)}
    {showDeposit && <>
      <p>{money(deposit)} deposit credited to service · {money(299)} protection fee · {money(deposit + 299)} due now.</p>
      <p>{money(offer.labor_cents + offer.materials_cents - deposit)} service balance after completion.</p>
      <p>For this sandbox exercise, cancellations, no-shows and captures after hold expiration are routed for a full test refund.</p>
      <SandboxCheckoutForm booking={request.id} quote={offer.id} total={money(deposit + 299)} balance={false} />
    </>}
    {showRecovery && accepted && <>
      <p role="status">This confirmed test booking has no recorded deposit. You can recover it without changing the appointment time or accepted price.</p>
      <SandboxCheckoutForm booking={request.id} quote={accepted.id} total={money(Math.min(5000, total) + 299)} balance={false} recovery />
    </>}
    {showBalance && <SandboxCheckoutForm booking={request.id} quote={captured.quote_id} total={money(captured.balance_due)} balance />}
  </section>;
}
