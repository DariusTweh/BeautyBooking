import type { Metadata } from "next";
import Link from "next/link";
import { signOut } from "@/app/auth/actions";
import { bookingTime } from "@/lib/booking-format";
import { bookingStatus, statusLabels } from "@/lib/bookings";
import { money } from "@/lib/format";
import { bookingPaymentsForList } from "@/lib/stripe-sandbox/booking-payment";
import { requireIdentity } from "@/lib/session";
import { Container, PageHero } from "@/components/customer/sections";
import styles from "@/components/customer/customer.module.css";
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

  const activeStatuses = new Set(["requested", "awaiting_confirmation", "confirmed", "in_progress"]);
  const visits = result.data.map(request => ({
    request,
    status: bookingStatus(request, request.pending),
    payment: payments?.get(request.id),
  }));
  const isOpen = ({ status, payment }: typeof visits[number]) => activeStatuses.has(status) || payment?.payBalance;
  const active = visits.filter(isOpen);
  const past = visits.filter(visit => !isOpen(visit));

  function appointmentList(items: typeof visits) {
    return <ul className="unlisted stack">
      {items.map(({ request, status, payment }) => {
        const { pending } = request;
        const alternate = request.bookings && pending && Date.parse(pending.expires_at) > Date.now();
        return <li key={request.id} className={styles.appointmentRow}>
          <Link href={`/bookings/${request.id}`}>{request.service_name} · {request.business_name}</Link>
          <p>{bookingTime(request.bookings?.starts_at ?? pending?.starts_at ?? request.requested_start, request.bookings?.quote?.timezone ?? pending?.timezone ?? request.timezone)} · {statusLabels[status]}</p>
          {alternate && <p>Alternate time offered</p>}
          {payment?.service != null && <p>{payment.label} · {money(payment.captured - payment.refunded)} paid · {money(payment.remaining)} remaining service balance</p>}
          {!payments && <p>Payment status temporarily unavailable</p>}
        </li>;
      })}
    </ul>;
  }

  return (
    <Container className="page-space stack">
      <PageHero title="Your account" description={email} />
      <section className="panel stack">
        <h2>Your appointments</h2>
        {visits.length ? <>
          <div className="stack"><h3>Open and upcoming</h3>{active.length ? appointmentList(active) : <p>No open appointments.</p>}</div>
          {!!past.length && <div className="stack"><h3>Past appointments</h3>{appointmentList(past)}</div>}
        </> : <p>You have no appointments yet. Find your professional to request a time.</p>}
        <Link href="/find" className="button">Find by name</Link>
      </section>
      <TrustNotifications />
      <div className="actions">
        <Link href="/groups" className="button secondary">Group bookings</Link>
        <Link href="/pro" className="button secondary">Switch to professional mode</Link>
        <form action={signOut}><button className="button secondary">Sign out</button></form>
      </div>
      {notice === "sign-out" && <p className="feedback error">Sign-out failed. Please try again.</p>}
    </Container>
  );
}
