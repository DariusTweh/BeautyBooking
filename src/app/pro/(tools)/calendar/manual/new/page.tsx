import { randomUUID } from "node:crypto";
import Link from "next/link";
import { NewManualAppointment, StylistClientForm } from "@/components/manual-forms";
import { getOwnBusiness, requireIdentity } from "@/lib/session";
import { rowId } from "@/lib/validation";

export default async function NewAppointmentPage({ searchParams }: { searchParams: Promise<{ client?: string }> }) {
  const [business, { client }, query] = await Promise.all([getOwnBusiness(), requireIdentity(), searchParams]);
  if (!business || business.status === "suspended") return <p>Set up an active business to add appointments.</p>;
  const [services, clients] = await Promise.all([
    client.from("services").select("id,name,duration_minutes,labor_cents,materials_cents")
      .eq("business_id", business.id).eq("active", true).order("name"),
    client.from("stylist_clients").select("id,name").eq("business_id", business.id).order("name"),
  ]);
  if (services.error || clients.error) throw new Error("Couldn't load appointment options.");
  const requested = rowId.safeParse(query.client);
  const selected = requested.success && clients.data.some(item => item.id === requested.data) ? requested.data : undefined;

  return <>
    <header className="fv-page-heading"><h1>Add appointment</h1><Link href="/pro/calendar">Back to calendar</Link></header>
    {!services.data.length && <section className="fv-card fv-stack"><p>Add an active service before scheduling.</p><Link href="/pro/services">Open services</Link></section>}
    {services.data.length > 0 && clients.data.length > 0 && <section className="fv-card fv-stack">
      <NewManualAppointment id={randomUUID()} timezone={business.timezone} services={services.data} clients={clients.data} selected={selected} />
    </section>}
    {clients.data.length ? <details className="fv-card"><summary>Add a new client</summary><div className="fv-details-body"><StylistClientForm next="manual" /></div></details>
      : <section className="fv-card fv-stack"><h2>Add a client first</h2><StylistClientForm next="manual" /></section>}
  </>;
}
