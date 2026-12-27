import Link from "next/link";
import { notFound } from "next/navigation";
import { StylistClientForm } from "@/components/manual-forms";
import { bookingStatus, statusLabels } from "@/lib/bookings";
import { bookingTime } from "@/lib/booking-format";
import type { Tables } from "@/lib/database.types";
import { money } from "@/lib/format";
import { getOwnBusiness, requireIdentity } from "@/lib/session";
import { rowId } from "@/lib/validation";

export default async function ClientDetails({ params }: { params: Promise<{ id: string }> }) {
  const [business, { client }, { id }] = await Promise.all([getOwnBusiness(), requireIdentity(), params]);
  if (!business || !rowId.safeParse(id).success) notFound();
  const [record, history] = await Promise.all([
    client.from("stylist_clients").select("*").eq("business_id", business.id).eq("id", id).maybeSingle(),
    client.from("manual_appointments").select("*").eq("business_id", business.id).eq("client_id", id)
      .order("starts_at", { ascending: false }).limit(100),
  ]);
  if (record.error || history.error) throw new Error("Couldn't load client records.");
  if (!record.data) notFound();
  const linked = record.data.booking_customer_id ? await client.from("booking_requests")
    .select("id,status,service_name,requested_start,request_expires_at,timezone,bookings(starts_at),pending:booking_quotes!booking_requests_pending_quote_fk(expires_at)")
    .eq("business_id", business.id).eq("customer_id", record.data.booking_customer_id)
    .order("created_at", { ascending: false }).limit(100) : null;
  const now = Date.now();
  const upcoming = history.data.filter(item => item.status === "scheduled" && Date.parse(item.starts_at) >= now).reverse();
  const upcomingIds = new Set(upcoming.map(item => item.id));
  const past = history.data.filter(item => !upcomingIds.has(item.id));

  function appointments(items: Tables<"manual_appointments">[], empty: string) {
    return items.length ? <ul className="fv-records">{items.map(item => <li key={item.id}>
      <div><Link href={`/pro/calendar/manual/${item.id}`}>{item.service_name}</Link>
        <p className="fv-muted fv-small">{bookingTime(item.starts_at, item.timezone)} · {item.status === "no_show" ? "No-show" : item.status}</p>
      </div>
      {item.status !== "cancelled" && <span>{money(item.price_cents - item.external_paid_cents)} due</span>}
    </li>)}</ul> : <p className="fv-muted">{empty}</p>;
  }
  return <>
    <header className="fv-page-heading">
      <div><Link href="/pro/clients">Clients</Link><h1>{record.data.name}</h1></div>
      {business.status !== "suspended" && <Link className="fv-action" href={`/pro/calendar/manual/new?client=${id}`}>Book again</Link>}
    </header>
    <section className="fv-card fv-stack"><h2>Upcoming appointments</h2>{appointments(upcoming, "No upcoming appointments.")}</section>
    <section className="fv-card fv-stack"><h2>Appointment history</h2>{appointments(past, "No previous appointments.")}</section>
    {linked && <section className="fv-card fv-stack"><h2>Favored booking history</h2>
      {linked.error ? <p role="status">Booking history is temporarily unavailable.</p> :
        <ul className="fv-records">{(linked.data ?? []).map(item => <li key={item.id}>
          <div><Link href={`/pro/calendar/${item.id}`}>{item.service_name}</Link>
            <p className="fv-muted fv-small">{bookingTime(item.bookings?.starts_at ?? item.requested_start, item.timezone)}</p></div>
          <span className="fv-status">{statusLabels[bookingStatus(item,item.pending)]}</span>
        </li>)}</ul>}
    </section>}
    {business.status !== "suspended" && <section className="fv-card fv-stack"><h2>Contact and private notes</h2><StylistClientForm record={record.data} /></section>}
  </>;
}
