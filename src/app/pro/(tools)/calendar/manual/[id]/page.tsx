import Link from "next/link";
import { notFound } from "next/navigation";
import { ManualAppointmentControls } from "@/components/manual-forms";
import { bookingTime, localDate } from "@/lib/booking-format";
import { money } from "@/lib/format";
import { getOwnBusiness, requireIdentity } from "@/lib/session";
import { rowId } from "@/lib/validation";

const statuses = { scheduled: "Scheduled", cancelled: "Cancelled", completed: "Completed", no_show: "No-show" };

export default async function ManualAppointmentPage({ params }: { params: Promise<{ id: string }> }) {
  const [business, { client }, { id }] = await Promise.all([getOwnBusiness(), requireIdentity(), params]);
  if (!business || !rowId.safeParse(id).success) notFound();
  const result = await client.from("manual_appointments").select("*,stylist_clients(name)").eq("business_id", business.id).eq("id", id).maybeSingle();
  if (result.error) throw new Error("Couldn't load the appointment.");
  if (!result.data) notFound();

  const item = result.data;
  const local = `${localDate(item.starts_at, business.timezone)}T${new Intl.DateTimeFormat("en-GB", {
    timeZone: business.timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(new Date(item.starts_at))}`;
  return <>
    <header className="fv-page-heading"><h1>{item.service_name}</h1><Link href={`/pro/calendar?date=${localDate(item.starts_at, business.timezone)}`}>Back to calendar</Link></header>
    <section className="fv-card fv-stack">
      <p><Link href={`/pro/clients/${item.client_id}`}>{item.stylist_clients?.name ?? "Client record"}</Link> · {statuses[item.status]}</p>
      <p>{bookingTime(item.starts_at, item.timezone)} · {(Date.parse(item.ends_at) - Date.parse(item.starts_at)) / 60000} min</p>
      <dl className="fv-metrics">
        <div><dt>Agreed price</dt><dd>{money(item.price_cents)}</dd></div>
        <div><dt>Requested deposit</dt><dd>{money(item.deposit_cents)}</dd></div>
        <div><dt>Payment recorded</dt><dd>{item.external_paid_cents ? money(item.external_paid_cents) : "Unpaid"}</dd></div>
      </dl>
      {item.external_paid_cents > 0 && <p className="fv-muted">Recorded by the stylist as paid outside Favored.</p>}
      {item.status !== "cancelled" && <p>Remaining recorded balance · {money(item.price_cents - item.external_paid_cents)}</p>}
    </section>
    {business.status !== "suspended" && <section className="fv-card fv-stack">
      <h2>Manage appointment</h2>
      <ManualAppointmentControls item={item} timezone={business.timezone} start={local} hasStarted={Date.parse(item.starts_at) <= Date.now()} />
    </section>}
  </>;
}
