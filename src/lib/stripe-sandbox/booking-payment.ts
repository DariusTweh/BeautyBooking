import { merchantForOnboarding } from "./merchant-enrollment";
import type { Tables } from "../database.types";
import { sandboxConfig } from "./config";
import { sandboxDb } from "./store";

type Booking = Pick<Tables<"booking_requests">, "id" | "business_id" | "customer_id" | "status">;
export type PaymentQuote = Pick<Tables<"booking_quotes">, "id" | "labor_cents" | "materials_cents"> & { starts_at?: string };

type Charge = {
  id: string; phase: "deposit" | "balance"; disposition: string; gross: number;
  external_refunded: number; refund_status: string | null;
};

type PaymentRow = {
  booking_id: string; enrolled: boolean; frozen: boolean; financial_hold: boolean;
  quote_id: string | null; service: number | null; deposit: number | null; protection: number | null;
  history: Charge[]; open_phases: string[]; review: boolean;
};

export async function loadBookingPayments(bookings: readonly (Booking & { quote?: PaymentQuote | null })[]) {
  if (!bookings.length) return new Map<string, BookingPayment>();
  const config = sandboxConfig();
  if (!config) return new Map<string, BookingPayment>();
  const inputs = bookings.map(booking => ({
    booking_id: booking.id, business_id: booking.business_id, customer_id: booking.customer_id,
    quote_id: booking.quote?.id ?? null,
  }));
  const rows = await sandboxDb(config, async db => {
    const hostedMerchant = config.hostedBusiness
      ? await merchantForOnboarding(db, config, config.hostedBusiness)
      : undefined;
    return (await db.query<PaymentRow>(`
    select input.booking_id, (case when $3::uuid is not null then coalesce(input.business_id=$3 and $2::text is not null,false)
        else coalesce(seller.active and seller.paused_reason is null,false) end) enrolled,
      snapshot.id is not null frozen, trust_ops.financial_hold(input.booking_id) financial_hold,
      snapshot.quote_id, snapshot.labor+snapshot.materials service, coalesce(snapshot.deposit,stripe_sandbox.preview_policy_deposit(input.booking_id,input.quote_id,input.customer_id,case when $3::uuid is null or input.business_id=$3 then $2 end)) deposit, snapshot.protection,
      coalesce(charges.history,'[]'::jsonb) history, coalesce(attempts.open_phases,'{}') open_phases,
      coalesce(attempts.review,false) review
    from jsonb_to_recordset($1::jsonb) input(booking_id uuid,business_id uuid,customer_id uuid,quote_id uuid)
    left join stripe_sandbox.sellers seller on seller.business_id=input.business_id
    left join lateral (
      select s.* from stripe_sandbox.snapshots s
      where s.booking_id=input.booking_id and s.business_id=input.business_id and s.customer_id=input.customer_id
        and (s.quote_id=input.quote_id or exists (
          select from stripe_sandbox.checkouts ck where ck.snapshot_id=s.id and ck.status<>'expired'
        ))
      order by exists (select from stripe_sandbox.checkouts ck join stripe_sandbox.charges c on c.checkout_id=ck.id
        where ck.snapshot_id=s.id and c.phase='deposit' and c.disposition='accepted') desc,
        (s.quote_id=input.quote_id) desc nulls last, s.consent_at desc
      limit 1
    ) snapshot on true
    left join lateral (
      select array_agg(distinct ck.phase) filter (where ck.status in ('creating','open')) open_phases,
        bool_or(ck.status='review') review
      from stripe_sandbox.checkouts ck join stripe_sandbox.snapshots s on s.id=ck.snapshot_id
      where s.booking_id=input.booking_id and s.business_id=input.business_id and s.customer_id=input.customer_id
    ) attempts on true
    left join lateral (
      select jsonb_agg(jsonb_build_object('id',c.id,'phase',c.phase,'disposition',c.disposition,
        'gross',c.gross,'external_refunded',c.external_refunded,'refund_status',coalesce(
          (select f.status from stripe_sandbox.refunds f where f.charge_id=c.id
            order by (f.status='succeeded') desc,f.id desc limit 1),
          (select case when j.status='review' then 'under review' else 'pending' end
            from stripe_sandbox.jobs j where j.operation_key='refund:'||c.id)
        )) order by c.recorded_at,c.id) history
      from stripe_sandbox.charges c join stripe_sandbox.checkouts ck on ck.id=c.checkout_id
      join stripe_sandbox.snapshots s on s.id=ck.snapshot_id
      where s.booking_id=input.booking_id and s.business_id=input.business_id and s.customer_id=input.customer_id
    ) charges on true`, [JSON.stringify(inputs), hostedMerchant?.account_id ?? config.direct?.account ?? null, config.hostedBusiness ?? null])).rows;
  });
  const payments = new Map<string, BookingPayment>();
  const byBooking = new Map(rows.map(row => [row.booking_id, row]));
  for (const booking of bookings) {
    const row = byBooking.get(booking.id);
    if (!row || (!row.enrolled && !row.frozen && !row.history.length)) continue;
    payments.set(booking.id, summarizePayment(booking, row));
  }
  return payments;
}

type BookingPayment = ReturnType<typeof summarizePayment>;

function summarizePayment(booking: Booking & { quote?: PaymentQuote | null }, row: PaymentRow) {
  const depositCharge = row.history.find(charge => charge.phase === "deposit" && charge.disposition === "accepted");
  const balanceCharge = row.history.find(charge => charge.phase === "balance" && charge.disposition === "accepted");
  const service = row.service ?? (booking.quote ? booking.quote.labor_cents + booking.quote.materials_cents : null);
  const deposit = row.deposit ?? (service === null ? 0 : service > 5000 && service < 5050 ? service - 50 : Math.min(service, 5000));
  const protection = row.protection ?? 299;
  const remaining = service === null ? 0 : Math.max(0, service - deposit);
  const captured = (depositCharge?.gross ?? 0) + (balanceCharge?.gross ?? 0);
  const refunded = (depositCharge?.external_refunded ?? 0) + (balanceCharge?.external_refunded ?? 0);
  const cancelled = ["cancelled_customer", "cancelled_professional", "no_show", "declined", "expired"].includes(booking.status);
  const hasRefund = row.history.some(charge => charge.refund_status || charge.disposition === "refund_due");
  const unresolvedDeposit = row.history.some(charge => charge.phase === "deposit" &&
    (charge.disposition === "review" || charge.external_refunded < charge.gross));
  const recovery = row.enrolled && !row.financial_hold && booking.status === "confirmed" && !!booking.quote &&
    (!booking.quote.starts_at || Date.parse(booking.quote.starts_at) > Date.now()) &&
    !depositCharge && !row.review && !unresolvedDeposit;
  const payDeposit = row.enrolled && !row.financial_hold && booking.status === "awaiting_confirmation" &&
    !!booking.quote && !depositCharge && !row.review;
  const payBalance = row.enrolled && !row.financial_hold && booking.status === "completed" &&
    !!depositCharge && !balanceCharge && remaining > 0 && !refunded && !hasRefund && !row.review;

  let label = "Payment required when quoted";
  if (cancelled) label = captured > refunded ? "Refund pending or under review" : "No payment due";
  else if (depositCharge) label = balanceCharge || !remaining ? "Fully paid" :
    booking.status === "completed" ? "Balance due" : "Deposit paid";
  else if (payDeposit || recovery || row.frozen) label = "Deposit due";
  if (!cancelled && row.open_phases.length) label = "Checkout started";
  if (!captured && hasRefund && !recovery) label = row.history.some(charge =>
    charge.disposition === "refund_due" && charge.external_refunded < charge.gross) ? "Refund pending or under review" : "Refunded";
  if (refunded > 0) label = refunded === captured ? "Refunded" : "Partially refunded";
  if (row.review) label = "Payment under review";

  return {
    ...row, service, deposit, protection, captured, refunded, remaining: cancelled || balanceCharge ? 0 : remaining,
    depositCharge, balanceCharge, label, payDeposit, payBalance, recovery,
    balanceQuote: row.quote_id ?? booking.quote?.id,
  };
}

export async function bookingPaymentsForList(bookings: Parameters<typeof loadBookingPayments>[0]) {
  try {
    return await loadBookingPayments(bookings);
  } catch {
    return null;
  }
}
