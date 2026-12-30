import "./favored/workspace.css";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import type { ReactNode } from "react";
import { reviewInvoiceLine, saveBalanceMethods, updateInvoice } from "@/app/invoice-actions";
import { balanceMethods, balanceMethodLabels, balanceMethodText, type AppointmentInvoice } from "@/lib/appointment-invoice";
import { bookingTime } from "@/lib/booking-format";
import type { Json } from "@/lib/database.types";
import { money } from "@/lib/format";
import { InvoiceTimestamp } from "./invoice-timestamp";
import { OperationalForm } from "./operational-forms";
import { SandboxCheckoutForm } from "./sandbox-checkout-form";

const labels: Record<string, string> = {
  proposed: "Awaiting your review",
  verbal: "Verbal agreement reported by stylist",
  approved: "Confirmed by customer",
  declined: "Declined",
  withdrawn: "Withdrawn",
  disputed: "Disputed",
  waived: "Waived",
  applied: "Applied",
  assessment: "Assessed under accepted policy",
  reviewed: "Reviewed by Favored",
  reported: "Reported by stylist",
  confirmed: "Confirmed by customer",
};

export function BalanceMethodSettings({ methods }: { methods: string[] }) {
  return <section className="fv-card fv-stack">
    <h2>Accepted balance payments</h2>
    <p>Customers pay their booking deposit and Favored booking fee online. Choose how they can pay the remaining appointment balance.</p>
    <OperationalForm action={saveBalanceMethods} label="Save balance methods">
      <BalanceMethodFields methods={methods} legend="Payment methods for new appointments" />
      <p className="text-sm">Cash and external transfers are reported by your studio. Stripe verification is required for online deposits.</p>
    </OperationalForm>
  </section>;
}

function BalanceMethodFields({ methods, legend }: { methods: string[]; legend: string }) {
  return <fieldset className="fv-stack">
    <legend className="mb-2 font-medium">{legend}</legend>
    {balanceMethods.map(method => <label key={method} className="fv-check">
      <input type="checkbox" name="balance-method" value={method} defaultChecked={methods.includes(method)} />
      {balanceMethodLabels[method]}
    </label>)}
  </fieldset>;
}

function InvoiceSummary({ invoice, historical = false }: {
  invoice: AppointmentInvoice | AppointmentInvoice["history"][number]["invoice"];
  historical?: boolean;
}) {
  return <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2">
    <dt>{invoice.service_name} · Original agreed price</dt><dd>{money(invoice.original)}</dd>
    {invoice.options.map((option, index) => <div className="contents" key={index}>
      <dt className="pl-3 text-sm">{option.name} (included)</dt><dd>{money(option.cents)}</dd>
    </div>)}
    {historical && invoice.adjustments.map(item => <div className="contents" key={item.id}>
      <dt>{item.description} · {labels[item.state] ?? item.state}</dt>
      <dd>{money(item.kind === "discount" ? -item.cents : item.cents)}</dd>
    </div>)}
    {!!invoice.late_state && <><dt>Late fee · {labels[invoice.late_state]}</dt><dd>{money(invoice.late_fee)}</dd></>}
    <dt className="border-t border-line pt-2 font-medium">Current service and charges</dt><dd className="border-t border-line pt-2 font-medium">{money(invoice.total)}</dd>
    <dt>Service deposit paid, after refunds</dt><dd>{money(invoice.deposit_paid)}</dd>
    <dt>Original Favored booking fee</dt><dd>{money(invoice.booking_fee)}</dd>
    {!!invoice.electronic_paid && <><dt>Stripe-verified balance payments, after refunds</dt><dd>{money(invoice.electronic_paid)}</dd></>}
    {!!invoice.external_paid && <><dt>External payments reported, after reported refunds</dt><dd>{money(invoice.external_paid)}</dd></>}
    {!!invoice.refunds && <><dt>Stripe-verified refunds</dt><dd>{money(invoice.refunds)}</dd></>}
    {!!invoice.disputed_cents && <><dt>Disputed charges</dt><dd>{money(invoice.disputed_cents)}</dd></>}
    {!!invoice.overpayment && <><dt>Overpayment for reconciliation</dt><dd>{money(invoice.overpayment)}</dd></>}
    <dt className="border-t border-line pt-3 font-medium">Outstanding balance</dt>
    <dd className="border-t border-line pt-3 font-medium">{money(invoice.outstanding)}</dd>
  </dl>;
}

function Reason({ label = "Reason" }: { label?: string }) {
  return <label className="fv-field">{label}<textarea name="reason" rows={2} maxLength={500} required /></label>;
}
function Amount() {
  return <label className="fv-field">Amount in dollars<input name="amount" inputMode="decimal" required placeholder="0.00" /></label>;
}
function Agreement() {
  return <>
    <label className="fv-field">Customer agreement<select name="agreement" defaultValue="digital">
      <option value="digital">Request digital approval</option>
      <option value="verbal">Verbally agreed with customer</option>
    </select></label>
    <InvoiceTimestamp label="When the verbal agreement occurred" />
  </>;
}

export function IndividualAppointmentInvoice({ booking, invoice, professional, timezone, addOns, verifying, funds, receipts }: {
  booking: string;
  invoice: AppointmentInvoice;
  professional: boolean;
  timezone: string;
  addOns: { id: string; name: string; price_cents: number }[];
  verifying?: boolean;
  funds: string[];
  receipts: Record<string, Json | undefined>;
}) {
  const action = (command: string, label: string, target: string | null = null, fields?: ReactNode) =>
    <OperationalForm action={updateInvoice.bind(null, booking, command, randomUUID(), target)} label={label}>{fields}</OperationalForm>;
  const editable = invoice.active && !invoice.checkout_open;
  const externalMethods = invoice.methods.filter(method => method !== "card");
  const payByCard = !professional && invoice.card_checkout_allowed && invoice.methods.includes("card") &&
    !invoice.disputed && !invoice.reconciliation && invoice.outstanding >= 50;
  return <section id="payment" className="fv-invoice fv-workflow fv-card fv-stack min-w-0 scroll-mt-36 [overflow-wrap:anywhere]" aria-labelledby="invoice-heading">
    <h2 id="invoice-heading">Appointment invoice</h2>
    <p>Accepted for the remaining balance · {balanceMethodText(invoice.methods)}</p>
    <InvoiceSummary invoice={invoice} />
    {invoice.method_proposal && <div className="fv-record fv-stack">
      <p>Proposed balance payment methods · {balanceMethodText(invoice.method_proposal.methods)}</p>
      {editable && (professional ? action("withdraw-methods", "Withdraw method proposal", invoice.method_proposal.id) :
        <div className="flex flex-wrap gap-3">
          {action("approve-methods", "Accept payment methods", invoice.method_proposal.id)}
          {action("decline-methods", "Keep current methods", invoice.method_proposal.id)}
        </div>)}
    </div>}
    {invoice.verbal > 0 && <p>{money(invoice.verbal)} of the service total is based on agreements reported by your stylist.</p>}
    {!invoice.card_checkout_allowed && invoice.active && invoice.outstanding > 0 && <p>Card settlement opens after the stylist marks the service completed.</p>}
    {invoice.disputed && <p role="status">Card payment is paused while the invoice is disputed.</p>}
    {(invoice.reconciliation || invoice.overpayment > 0) && <p role="status">A payment needs reconciliation. Review the payment activity or contact Favored support.</p>}
    {invoice.checkout_open && <p role="status">{verifying
      ? "Waiting for Stripe’s signed payment confirmation. Refresh to see the latest payment status."
      : "A Stripe Checkout is open. Invoice edits can resume after it closes. Customers can still challenge a charge."}</p>}
    {invoice.schedule_conflict && professional && <p role="status">The updated expected end overlaps another booking.
      {" "}<Link className="underline" href="/pro/calendar">Review your calendar</Link> and discuss timing with the customer.</p>}
    {invoice.adjustments.some(item => item.duration_minutes > 0) && <p>Expected end · {bookingTime(invoice.expected_end, timezone)}</p>}
    {funds.length > 0 && <p>Stripe funds · {funds.join(" · ")}</p>}

    {invoice.adjustments.length > 0 && <div className="fv-stack">
      <h3>Adjustments</h3>
      {invoice.adjustments.map(item => <div className="fv-record fv-stack" key={item.id}>
        <div className="flex flex-wrap justify-between gap-2">
          <strong>{item.description}</strong><strong>{money(item.kind === "discount" ? -item.cents : item.cents)}</strong>
        </div>
        <p>{item.reason} · {item.state === "proposed" && professional ? "Awaiting customer approval" : labels[item.state]}</p>
        {item.agreement === "verbal" && <p>{professional ? "You reported a verbal agreement." : "Your stylist reported that you verbally agreed to this additional charge."}
          {" "}Reported agreement time · {bookingTime(item.agreed_at ?? item.created_at, timezone)}</p>}
        <p className="text-sm">Entered {bookingTime(item.created_at, timezone)}
          {item.responded_at && ` · Response recorded ${bookingTime(item.responded_at, timezone)}`}</p>
        {item.duration_minutes > 0 && <p>Additional service time · {item.duration_minutes} minutes</p>}
        {item.state === "proposed" && <>
          <p>If approved, service and charges would total {money(invoice.total + item.cents)} with {money(Math.max(0, invoice.outstanding + item.cents - invoice.overpayment))} due at final settlement.</p>
          {editable && (professional ? action("withdraw", "Withdraw proposal", item.id) :
            <div className="flex flex-wrap gap-3">{action("approve", "Approve charge", item.id)}{action("decline", "Decline charge", item.id)}</div>)}
        </>}
        {editable && !professional && item.state === "verbal" && action("confirm-verbal", "Confirm verbal agreement", item.id)}
        {editable && professional && ["approved", "verbal", "disputed"].includes(item.state) && action("waive", "Waive charge", item.id)}
        {invoice.active && !professional && ["verbal", "approved"].includes(item.state) && <details>
          <summary>Challenge this charge</summary>
          {action("challenge-charge", "Send challenge", item.id, <Reason label="What is incorrect?" />)}
        </details>}
        {item.case_id && <Link className="underline" href={`/support/${item.case_id}`}>View support case</Link>}
      </div>)}
    </div>}

    {payByCard && !verifying && <SandboxCheckoutForm booking={booking} quote={invoice.quote_id}
      total={money(invoice.outstanding)} balance invoiceRevision={invoice.revision} />}
    {professional && editable && <div className="fv-stack">
      <h3>Manage invoice</h3>
      {!invoice.method_proposal && <details><summary>Propose different balance payment methods</summary>
        {action("propose-methods", "Send method proposal", null,
          <BalanceMethodFields methods={invoice.methods} legend="Proposed payment methods" />)}
      </details>}
      {addOns.length > 0 && <details><summary>Add an existing service add-on</summary>
        {action("add-charge", "Save add-on", null, <>
          <label className="fv-field">Service add-on<select name="add-on" required defaultValue="">
            <option value="" disabled>Select add-on</option>
            {addOns.map(item => <option key={item.id} value={item.id}>{item.name} · {money(item.price_cents)}</option>)}
          </select></label>
          <Reason /><Agreement />
        </>)}
      </details>}
      <details><summary>Add a custom service charge</summary>
        {action("add-charge", "Save charge", null, <>
          <label className="fv-field">Service or material<input name="description" maxLength={160} required /></label>
          <Amount /><Reason />
          <label className="fv-field">Additional minutes (optional)<input name="minutes" type="number" min={0} max={720} /></label>
          <Agreement />
        </>)}
      </details>
      <details><summary>Apply a service discount</summary>
        {action("discount", "Apply discount", null, <>
          <label className="fv-field">Discount description<input name="description" maxLength={160} required /></label>
          <Amount /><Reason />
        </>)}
      </details>
      {externalMethods.length > 0 && <details><summary>Record cash or external payment</summary>
        {action("record-payment", "Record payment", null, <>
          <label className="fv-field">Payment method<select name="method">
            {externalMethods.map(method => <option key={method} value={method}>{balanceMethodLabels[method]}</option>)}
          </select></label>
          <Amount /><InvoiceTimestamp label="When payment was received" />
          <label className="fv-field">Reference or note (optional)<input name="note" maxLength={300} /></label>
        </>)}
      </details>}
      {invoice.outstanding > 0 && !invoice.disputed && action("request-payment", "Request remaining payment")}
    </div>}

    <details className="fv-stack">
      <summary>Payment records and receipts</summary>
      <div className="fv-stack">
        {invoice.electronic_payments.map(payment => <div className="fv-record" key={payment.id}>
          <p>{payment.disposition === "accepted" ? "Stripe-verified" : "Stripe reconciliation required"} · {payment.phase === "deposit" ? "Deposit and booking fee" : "Balance payment"} · {money(payment.gross)}</p>
          <p className="text-sm">{bookingTime(payment.created_at, timezone)} · {payment.id}</p>
          {typeof receipts[payment.id] === "string" && <a className="underline" href={String(receipts[payment.id])}
            target="_blank" rel="noreferrer">Stripe receipt</a>}
          {payment.refunded > 0 && <p>Refund confirmed by Stripe · {money(payment.refunded)}</p>}
        </div>)}
        {!!invoice.legacy_external && <p>Previously reported external settlement · {money(invoice.legacy_external)}</p>}
        {invoice.external_payments.map(payment => <div className="fv-record fv-stack" key={payment.id}>
          <p>{balanceMethodLabels[payment.method]} · {payment.reverses ? "Reported refund" : "Payment acknowledgment"} · {money(payment.cents)} · {labels[payment.state]}</p>
          <p className="text-sm">Reported transaction time {bookingTime(payment.occurred_at, timezone)} · Entered {bookingTime(payment.created_at, timezone)}</p>
          {payment.note && <p>{payment.note}</p>}
          {!invoice.checkout_open && !professional && payment.state === "reported" && action("confirm-payment", "Confirm reported amount", payment.id)}
          {!professional && ["reported", "confirmed"].includes(payment.state) && <details>
            <summary>Challenge reported amount</summary>{action("challenge-payment", "Send challenge", payment.id, <Reason label="What is incorrect?" />)}
          </details>}
          {!invoice.checkout_open && professional && !payment.reverses && ["reported", "confirmed"].includes(payment.state) && <details>
            <summary>Record an external refund</summary>
            {action("record-refund", "Record refund", payment.id, <><Amount /><InvoiceTimestamp label="When refund was sent" /></>)}
          </details>}
          {editable && professional && ["reported", "disputed"].includes(payment.state) && action("withdraw-payment", "Withdraw report", payment.id)}
          {payment.case_id && <Link className="underline" href={`/support/${payment.case_id}`}>View support case</Link>}
        </div>)}
      </div>
    </details>
    {invoice.history.length > 0 && <details>
      <summary>Earlier invoice versions</summary>
      <div className="fv-stack">{invoice.history.map(version => <details className="fv-record" key={version.id}>
        <summary>{bookingTime(version.created_at, timezone)} · {version.event}</summary>
        <InvoiceSummary invoice={version.invoice} historical />
      </details>)}</div>
    </details>}
  </section>;
}

export function StaffInvoiceEvidence({ invoice, timezone, booking, caseId, canDecide }: {
  invoice: AppointmentInvoice; timezone: string; booking: string; caseId: string; canDecide: boolean;
}) {
  const resolve = (id: string) => <OperationalForm
    action={reviewInvoiceLine.bind(null, caseId, booking, id, randomUUID())} label="Resolve invoice line">
    <label className="fv-field">Decision<select name="decision">
      <option value="keep">Keep on invoice</option><option value="remove">Remove from payable invoice</option>
    </select></label>
    <Reason label="Finance decision reason" />
  </OperationalForm>;
  return <section className="fv-card fv-stack">
    <h2>Appointment invoice evidence</h2>
    <InvoiceSummary invoice={invoice} historical />
    {invoice.adjustments.map(item => <div className="fv-record" key={item.id}>
      <strong>{item.description} · {money(item.kind === "discount" ? -item.cents : item.cents)}</strong>
      <p>{item.reason} · {labels[item.state]}</p>
      {canDecide && item.state === "disputed" && item.case_id === caseId && resolve(item.id)}
      <p>Entered {bookingTime(item.created_at, timezone)}
        {item.agreed_at && ` · ${item.agreement === "verbal" ? "Stylist-reported agreement" : "Customer approval"} ${bookingTime(item.agreed_at, timezone)}`}
        {item.responded_at && ` · Customer response ${bookingTime(item.responded_at, timezone)}`}</p>
    </div>)}
    {invoice.external_payments.map(payment => <div className="fv-record" key={payment.id}>
      <p>{payment.reverses ? "External refund" : "External payment"} · {balanceMethodLabels[payment.method]} · {money(payment.cents)} · {labels[payment.state]}</p>
      {canDecide && payment.state === "disputed" && payment.case_id === caseId && resolve(payment.id)}
    </div>)}
    {invoice.electronic_payments.map(payment => <p className="[overflow-wrap:anywhere]" key={payment.id}>
      Stripe · {payment.disposition} · {money(payment.gross)} · {payment.id}
    </p>)}
  </section>;
}
