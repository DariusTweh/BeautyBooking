import Link from "next/link";
import Form from "next/form";
import { notFound } from "next/navigation";
import { BookingList } from "@/components/workspace/booking-list";
import { EmptyState, TextLink, WorkspaceHeading, WorkspacePanel } from "@/components/workspace/ui";
import { clientReference } from "@/lib/booking-format";
import { isAppointment, stylistBookings, stylistPayments, type StylistBooking } from "@/lib/stylist-bookings";
import { getOwnBusiness } from "@/lib/session";


export async function OnlineClients({ searchParams }: { searchParams: Promise<{ q?: string; client?: string }> }) {
  const [business, query] = await Promise.all([getOwnBusiness(), searchParams]);
  if (!business && typeof query.client === "string") notFound();
  if (!business) return <><WorkspaceHeading title="Clients" /><WorkspacePanel title="Set up your workspace"><Link className="fv-action" href="/pro/setup">Start stylist setup</Link></WorkspacePanel></>;
  const bookings = await stylistBookings(business.id);
  const clients = new Map<string, StylistBooking[]>();
  for (const entry of bookings.toReversed()) {
    const id = entry.request.customer_id;
    const history = clients.get(id);
    if (history) history.push(entry);
    else clients.set(id, [entry]);
  }
  if (typeof query.client === "string") {
    const history = clients.get(query.client);
    if (!history) notFound();
    const payments = await stylistPayments(history);
    const upcoming = history.filter(entry => isAppointment(entry) && Date.parse(entry.start) >= Date.now()).toReversed();
    return <>
      <TextLink href="/pro/clients">All clients</TextLink>
      <WorkspaceHeading title={clientReference(query.client)}><Link href="/pro/invites" className="fv-action fv-action--secondary">Invite to book again</Link></WorkspaceHeading>
      <WorkspacePanel title="Upcoming appointments">
        {upcoming.length ? <BookingList entries={upcoming} timezone={business.timezone} payments={payments} showDate />
          : <EmptyState title="No upcoming appointments" description="New appointments for this client will appear here." />}
      </WorkspacePanel>
      <WorkspacePanel title="Booking history"><BookingList entries={history} timezone={business.timezone} payments={payments} showDate /></WorkspacePanel>
    </>;
  }
  const term = typeof query.q === "string" ? query.q.trim().slice(0, 100) : "";
  const matching = [...clients].filter(([id, history]) =>
    clientReference(id).toLowerCase().includes(term.toLowerCase()) ||
    history.some(entry => entry.request.service_name.toLowerCase().includes(term.toLowerCase())));
  return <>
    <WorkspaceHeading title="Clients" description="Search the client references and services in your booking history." />
    <nav className="fv-tabs" aria-label="Client directories"><Link href="/pro/clients">Saved clients</Link><Link aria-current="page" href="/pro/clients?view=online">Online bookings</Link></nav>
    <WorkspacePanel title="Client directory">
      <Form action="/pro/clients" className="fv-actions fv-inline-form" key={term}>
        <input type="hidden" name="view" value="online" />
        <div className="field"><label htmlFor="client-search">Client reference or service</label><input id="client-search" name="q" type="search" maxLength={100} defaultValue={term} /></div>
        <button className="fv-action fv-action--secondary">Search</button>
      </Form>
      {matching.length ? <ul className="fv-records">{matching.map(([id, history]) =>
        <li key={id}><Link href={`/pro/clients?client=${id}`}>{clientReference(id)}</Link><span>{history[0].request.service_name} · {history.length} {history.length === 1 ? "booking" : "bookings"}</span></li>
      )}</ul> : <EmptyState title={term ? "No matching clients" : "No clients yet"} description={term ? "Try another client reference or service name." : "The directory fills in as clients request appointments."} icon="clients" />}
    </WorkspacePanel>
  </>;
}
