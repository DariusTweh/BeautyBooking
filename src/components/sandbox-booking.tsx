import { balanceMethodText } from "@/lib/appointment-invoice";
import styles from "./booking-detail.module.css";
import { bookingFeeExplanation, sandboxCancellation } from "@/lib/booking-payment-copy";
import { isVerifyingCheckout } from "@/lib/stripe-sandbox/presentation";
import { money } from "@/lib/format";
import { loadBookingPayments } from "@/lib/stripe-sandbox/booking-payment";
import type { Tables } from "@/lib/database.types";
import { SandboxPaymentRefresh } from "./sandbox-payment-refresh";
import { RewardCheckoutPreview } from "./reward-checkout-preview";
import { SandboxCheckoutForm } from "./sandbox-checkout-form";

type Request = Tables<"booking_requests">;
type Quote = Tables<"booking_quotes">;

export async function loadSandboxBooking(request: Request, pending?: Quote, accepted?: Quote) {
  return (await loadBookingPayments([{ ...request, quote: accepted ?? pending }])).get(request.id);
}

export function SandboxBookingPanel({ request, offer, accepted, state, funds, professional, verifyingPayment, rewardPreview, suppressBalance, balanceMethods }: {
  request: Request; offer?: Quote; accepted?: Quote; state: NonNullable<Awaited<ReturnType<typeof loadSandboxBooking>>>;
  funds: string[]; professional: boolean; verifyingPayment?: boolean; rewardPreview?: boolean; suppressBalance?: boolean; balanceMethods?: string[];
}) {
  const verifying = isVerifyingCheckout(!!verifyingPayment, professional, request.status, state.open_phases);
  const payBalance = state.payBalance && !suppressBalance;
  const controls = !verifying && !professional;
  const depositTotal = money(state.deposit + state.protection);
  return <section id={professional ? undefined : "payment"} className="panel stack scroll-mt-44" aria-labelledby="sandbox-booking-title">
    <h2 id="sandbox-booking-title">Stripe sandbox payments</h2>
    <p>Test payments only. Your appointment page shows the payment status after Stripe confirms the payment.</p>
    {verifying && <SandboxPaymentRefresh />}
    {(state.payDeposit || state.recovery) && balanceMethods && <p>Remaining balance methods · {balanceMethodText(balanceMethods)}</p>}
    <p>Payment status · <strong>{state.label}</strong></p>
    {(state.financial_hold || state.review) && <p role="status">Checkout is unavailable while this payment is under review.</p>}
    {funds.length > 0 && <p>Funds status · <strong>{funds.join(" · ")}</strong></p>}
    {state.service !== null && <div className="booking-summary stack">
      <strong>{state.depositCharge || accepted ? "Payment breakdown" : "Payment breakdown before confirmation"}</strong>
      <dl className={styles.amounts}>
        <dt>Agreed service price</dt><dd>{money(state.service)}</dd>
        <dt>{state.depositCharge ? "Service deposit captured" : "Service deposit"}</dt><dd>{money(state.deposit)}</dd>
        <dt>Favored booking fee</dt><dd>{money(state.protection)}</dd>
        {(state.payDeposit || state.recovery) && <><dt>Total due now</dt><dd>{depositTotal}</dd></>}
        {payBalance && <><dt>Total due now</dt><dd>{money(state.remaining)}</dd></>}
        <dt>Total paid after refunds</dt><dd>{money(state.captured - state.refunded)}</dd>
        <dt>Remaining service balance</dt><dd>{money(state.remaining)}</dd>
        {state.refunded > 0 && <><dt>Refunded</dt><dd>{money(state.refunded)}</dd></>}
      </dl>
      <p className="small">{bookingFeeExplanation} The service deposit counts toward the agreed service price.</p>
    </div>}
    {controls && (state.payDeposit && offer || state.recovery && accepted || payBalance && state.balanceQuote) && <div className="stack">
      <p><strong>Cancellation and refund terms</strong></p>
      <p className="small">{sandboxCancellation} Payments captured after an expired booking hold are routed for a test refund.</p>
    </div>}
    {controls && rewardPreview && state.payDeposit && offer && state.service !== null && state.deposit >= 251 &&
      <RewardCheckoutPreview service={state.service} deposit={state.deposit} />}
    {controls && state.payDeposit && offer && <>
      <p>Continue to Stripe Checkout to pay the amount due. Check this appointment for confirmation after payment is verified.</p>
      <SandboxCheckoutForm booking={request.id} quote={offer.id} total={depositTotal} balance={false} methods={balanceMethods} />
    </>}
    {controls && state.recovery && accepted && <>
      <p role="status">This confirmed test booking has an unpaid deposit. Recovery keeps the appointment time and accepted price.</p>
      <SandboxCheckoutForm booking={request.id} quote={accepted.id} total={depositTotal} balance={false} recovery />
    </>}
    {controls && payBalance && state.balanceQuote &&
      <SandboxCheckoutForm booking={request.id} quote={state.balanceQuote} total={money(state.remaining)} balance />}
    {state.history.length > 0 && <details className={styles.activity}>
      <summary>Payment activity</summary>
    {state.history.map(item => <p key={item.id}>
      {item.phase === "deposit" ? "Deposit and booking fee" : "Service balance"} · {money(item.gross)} ·{" "}
      {item.external_refunded ? `${money(item.external_refunded)} refunded`
        : item.refund_status ? `Refund ${item.refund_status}`
        : item.disposition === "accepted" ? "Captured in sandbox" : "Reconciliation required"}
    </p>)}
    </details>}
  </section>;
}
