import { AveeyaAction, PageHeading } from "@/components/favored/ui";
import { OnlineClients } from "./online-clients";
import Form from "next/form";
import Link from "next/link";
import { StylistClientForm } from "@/components/manual-forms";
import { getOwnBusiness, requireIdentity } from "@/lib/session";

export default async function ClientsPage({ searchParams }: { searchParams: Promise<{ q?: string; client?: string; view?: string }> }) {
  const [business, { client }, params] = await Promise.all([getOwnBusiness(), requireIdentity(), searchParams]);
  if (params.client || params.view === "online") return <OnlineClients searchParams={Promise.resolve(params)} />;
  if (!business) return <><h1>Clients</h1><Link href="/pro/setup">Set up your business</Link></>;
  const query = typeof params.q === "string" ? params.q.trim().slice(0, 120) : "";
  let request = client.from("stylist_clients").select("id,name,contact_preference")
    .eq("business_id", business.id).order("name").order("id").limit(100);
  if (query) request = request.ilike("name", `%${query.replace(/[\\%_*]/g, "\\$&")}%`);
  const { data, error } = await request;
  if (error) throw new Error("Couldn't load your client directory.");
  return <>
    <PageHeading title="Clients" description="Find clients and view their booking history and private notes."
      actions={<AveeyaAction variant="primary-icon" href="/pro/calendar/manual/new">Add appointment</AveeyaAction>} />
    <nav className="fv-tabs" aria-label="Client directories"><Link aria-current="page" href="/pro/clients">Saved clients</Link><Link href="/pro/clients?view=online">Online bookings</Link></nav>
    <section className="fv-stack fv-card">
      <Form action="/pro/clients" className="fv-actions fv-inline-form">
        <div className="fv-field"><label htmlFor="client-search">Search clients by name</label>
          <input id="client-search" name="q" maxLength={120} type="search" defaultValue={query} />
        </div>
        <button className="fv-action fv-action--secondary">Search</button>
        {query && <Link href="/pro/clients">Clear</Link>}
      </Form>
      {data.length ? <ul className="fv-records">{data.map(item => <li key={item.id}>
        <Link href={`/pro/clients/${item.id}`}>{item.name}</Link><span className="fv-status">{item.contact_preference}</span>
      </li>)}</ul> : <p className="fv-muted">{query ? "No matching clients." : "Your client directory is empty."}</p>}
      {data.length === 100 && <p className="fv-muted">Showing up to 100 clients. Search by name to narrow the list.</p>}
    </section>
    {business.status !== "suspended" && <section className="fv-card fv-stack"><h2>Add client</h2><StylistClientForm /></section>}
  </>;
}
