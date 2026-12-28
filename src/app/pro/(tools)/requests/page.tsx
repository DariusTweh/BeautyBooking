import Link from "next/link";
import type { Metadata } from "next";
import { BookingList } from "@/components/workspace/booking-list";
import { EmptyState, WorkspaceHeading, WorkspacePanel } from "@/components/workspace/ui";
import { getOwnBusiness } from "@/lib/session";
import { stylistBookings, stylistPayments } from "@/lib/stylist-bookings";

export const metadata: Metadata = { title: "Requests" };
const filters = [["all", "Open"], ["new", "Needs your quote"], ["quoted", "Quote sent"], ["deposit", "Awaiting deposit"], ["alternate", "Alternate offered"], ["closed", "Closed"]] as const;

export default async function Requests({ searchParams }: { searchParams: Promise<{ filter?: string }> }) {
  const business = await getOwnBusiness();
  if (!business) return <><WorkspaceHeading title="Requests" /><WorkspacePanel title="Set up your workspace"><Link className="fv-action" href="/pro/setup">Start stylist setup</Link></WorkspacePanel></>;
  const { filter } = await searchParams;
  const selected = filters.find(([key]) => key === filter) ?? filters[0];
  const bookings = await stylistBookings(business.id);
  const open = bookings.filter(entry => entry.status === "requested" || (entry.status === "awaiting_confirmation" && !entry.request.instant_checkout) || entry.alternate);
  const closed = bookings.filter(entry => ["declined", "expired", "cancelled_customer", "cancelled_professional", "no_show"].includes(entry.status));
  const payments = await stylistPayments(selected[0] === "closed" ? closed : open);
  const deposit = (id: string) => {
    const payment = payments?.get(id);
    return !!payment && (payment.payDeposit || payment.open_phases.includes("deposit") ||
      (payment.frozen && !payment.depositCharge));
  };
  const visible = (selected[0] === "closed" ? closed : open.filter(entry => {
    switch (selected[0]) {
      case "new": return entry.status === "requested";
      case "quoted": return entry.status === "awaiting_confirmation" && (!payments || !deposit(entry.request.id));
      case "deposit": return entry.status === "awaiting_confirmation" && deposit(entry.request.id);
      case "alternate": return entry.alternate;
      default: return true;
    }
  })).toReversed();
  return <>
    <WorkspaceHeading title="Requests" description="Review new requests, follow up on quotes, and track deposits." />
    <WorkspacePanel title={selected[1]}>
      <nav className="fv-tabs" aria-label="Request status">
        {filters.map(([key, label]) => <Link key={key} href={`/pro/requests?filter=${key}`} aria-current={key === selected[0] ? "page" : undefined}>{label}</Link>)}
      </nav>
      {payments === null && <p role="status" className="muted">Deposit status is temporarily unavailable.</p>}
      {visible.length ? <BookingList entries={visible} timezone={business.timezone} payments={payments} showDate />
        : <EmptyState icon="requests" title="No matching requests" description="Requests that match this status will appear here." />}
    </WorkspacePanel>
  </>;
}
