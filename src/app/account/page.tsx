import type { Metadata } from "next";
import Link from "next/link";
import { signOut } from "@/app/auth/actions";
import { bookingTime } from "@/lib/booking-format";
import { bookingStatus, statusLabels } from "@/lib/bookings";
import { money } from "@/lib/format";
import { bookingPaymentsForList } from "@/lib/stripe-sandbox/booking-payment";
import { requireIdentity } from "@/lib/session";
import { TrustNotifications } from "@/components/trust-panels";

export const metadata: Metadata = { title: "Customer account" };

export default async function Account({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const { email, userId, client } = await requireIdentity();
  const { notice } = await searchParams;
  const result = await client.from("booking_requests").select("*, bookings(starts_at, quote:booking_quotes!bookings_id_active_quote_id_fkey(id, timezone, labor_cents, materials_cents)), pending:booking_quotes!booking_requests_pending_quote_fk(id, starts_at, expires_at, timezone, labor_cents, materials_cents)")
    .eq("customer_id", userId).order("created_at", { ascending: false });
  if (result.error) throw new Error("Couldn't load your appointments.");

  const payments = await bookingPaymentsForList(result.data.map(request => ({
    ...request, quote: request.bookings?.quote ?? request.pending,
  })));

  return (
    <div className="wrap narrow page-space stack">
      <div>
        <p className="eyebrow">Customer mode</p>
        <h1>Your account</h1>
        <p className="muted">{email}</p>
      </div>
      <section className="panel stack">
        <h2>Your appointments</h2>
        {result.data.length ? <ul className="unlisted stack">
          {result.data.map((request) => {
            const { pending } = request;
            const payment = payments?.get(request.id);
            return <li key={request.id} className="booking-summary">
              <Link href={`/bookings/${request.id}`}>{request.service_name} · {request.business_name}</Link>
              <p>{bookingTime(request.bookings?.starts_at ?? pending?.starts_at ?? request.requested_start, request.bookings?.quote?.timezone ?? pending?.timezone ?? request.timezone)} · {statusLabels[bookingStatus(request, pending)]}</p>
              {request.bookings && pending && Date.parse(pending.expires_at) > Date.now() && <p>Alternate time offered</p>}
              {payment?.service != null && <p>{payment.label} · {money(payment.captured - payment.refunded)} paid · {money(payment.remaining)} remaining service balance</p>}
              {!payments && <p>Payment status temporarily unavailable</p>}
            </li>;
          })}
        </ul> : <p>You have no appointments yet. Find your professional to request a time.</p>}
        <Link href="/find" className="button">Find by name</Link>
      </section>
      <TrustNotifications />
      <div className="actions">
        <Link href="/groups" className="button secondary">Group bookings</Link>
        <Link href="/pro" className="button secondary">Switch to professional mode</Link>
        <form action={signOut}><button className="button secondary">Sign out</button></form>
      </div>
      {notice === "sign-out" && <p className="feedback error">Sign-out failed. Please try again.</p>}
    </div>
  );
}
