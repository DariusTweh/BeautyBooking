import { isVerifyingCheckout } from "@/lib/stripe-sandbox/presentation";
import { money } from "@/lib/format";
import { sandboxConfig } from "@/lib/stripe-sandbox/config";
import { one, sandboxDb } from "@/lib/stripe-sandbox/store";
import type { Tables } from "@/lib/database.types";
import { SandboxPaymentRefresh } from "./sandbox-payment-refresh";
import { SandboxCheckoutForm } from "./sandbox-checkout-form";

type Request = Tables<"booking_requests">;
type Quote = Tables<"booking_quotes">;

function depositForTotal(total: number) {
  return total > 5000 && total < 5050 ? total - 50 : Math.min(5000, total);
}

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
    const open = (await db.query<{ phase: string }>(`select distinct ck.phase
      from stripe_sandbox.checkouts ck join stripe_sandbox.snapshots s on s.id=ck.snapshot_id
      where s.booking_id=$1 and s.customer_id=$2 and s.business_id=$3
      and s.quote_id in ($4,$5) and ck.status in ('creating','open')`,
    [request.id, request.customer_id, request.business_id, pending?.id ?? null, accepted?.id ?? null])).rows;
    const selected = pending ? await one(db, "select 1 from stripe_sandbox.snapshots where booking_id=$1 and quote_id=$2", [request.id, pending.id]) : null;
    const recoverySnapshot = accepted ? await one(db, "select 1 from stripe_sandbox.snapshots where booking_id=$1 and quote_id=$2", [request.id, accepted.id]) : null;
    const paymentRequired = !!seller?.active && !seller.paused_reason;
    if (!seller && !history.length && !selected && !recoverySnapshot && !pending) return null;
    return {
      enrolled: paymentRequired,
      paymentRequired,
      checkoutStarted: !!selected || !!recoverySnapshot,
      recoveryEligible: paymentRequired && request.status === "confirmed" && !!accepted && !history.some(item => item.phase === "deposit"),
      history,
      openPhases: open.map(item => item.phase),
    };
  });
}

export function SandboxBookingPanel({ request, offer, accepted, state, professional, verifyingPayment }: {
  request: Request; offer?: Quote; accepted?: Quote; state: NonNullable<Awaited<ReturnType<typeof loadSandboxBooking>>>; professional: boolean; verifyingPayment?: boolean;
}) {
  const captured = state.history.find((item) => item.phase === "deposit" && item.disposition === "accepted");
  const balancePaid = state.history.some((item) => item.phase === "balance" && item.disposition === "accepted");
  const verifying = isVerifyingCheckout(!!verifyingPayment, professional, request.status, state.openPhases);
  const showDeposit = !verifying && !professional && state.paymentRequired && offer && request.status === "awaiting_confirmation";
  const showBalance = !verifying && !professional && state.enrolled && !balancePaid && captured && captured.balance_due >= 50 && request.status === "completed";
  const showRecovery = !verifying && !professional && state.recoveryEligible && !!accepted;
  if (!verifying && !showDeposit && !showBalance && !showRecovery && !state.history.length && !state.checkoutStarted && state.enrolled) return null;
  const paymentQuote = accepted ?? offer;
  const total = (paymentQuote?.labor_cents ?? 0) + (paymentQuote?.materials_cents ?? 0);
  const deposit = depositForTotal(total);
  const remaining = Math.max(total - deposit, 0);
  return <section className="panel stack" aria-labelledby="sandbox-booking-title">
    <h2 id="sandbox-booking-title">{state.paymentRequired || state.checkoutStarted || state.history.length ? "Stripe sandbox payments" : "Scheduling-only booking"}</h2>
    <p>Test funds only. Payment status updates after Stripe’s signed event is reconciled by the payment worker.</p>
    {verifying && <SandboxPaymentRefresh />}
    {(offer || captured) && <div className="booking-summary stack">
      <strong>{captured ? "Payment breakdown" : "Payment breakdown before confirmation"}</strong>
      <p>Service price · {money(total)}</p>
      <p>{captured ? "Service deposit paid" : "Deposit due now"} · {money(captured ? captured.gross - 299 : deposit)}</p>
      <p>One booking protection fee · {money(299)}</p>
      <p>Remaining service balance · {money(balancePaid ? 0 : captured?.balance_due ?? remaining)}</p>
      {captured && request.status === "completed" && <p><strong>{balancePaid || captured.balance_due === 0 ? "Fully paid" : "Balance due"}</strong></p>}
    </div>}
    {!state.paymentRequired && !state.checkoutStarted && !state.history.length && <p role="status">Scheduling-only booking. No payment is collected unless the professional enables sandbox payment-required bookings.</p>}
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
      <SandboxCheckoutForm booking={request.id} quote={accepted.id} total={money(depositForTotal(accepted.labor_cents + accepted.materials_cents) + 299)} balance={false} recovery />
    </>}
    {showBalance && <SandboxCheckoutForm booking={request.id} quote={captured.quote_id} total={money(captured.balance_due)} balance />}
  </section>;
}
