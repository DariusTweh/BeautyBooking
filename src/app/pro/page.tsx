import type { Metadata } from "next";
import Link from "next/link";
import { BookingList } from "@/components/workspace/booking-list";
import { ShareLink } from "@/components/workspace/share-link";
import { EmptyState, TextLink, WorkspaceHeading, WorkspacePanel } from "@/components/workspace/ui";
import { localDate } from "@/lib/booking-format";
import { getOwnBusiness } from "@/lib/session";
import { readGroup } from "@/lib/group-booking";
import { GroupsList } from "@/components/group-dashboard";
import { isAppointment, stylistBookings, stylistPayments } from "@/lib/stylist-bookings";
import { intersectsDay } from "@/lib/workspace-calendar";

export const metadata: Metadata = { title: "Professional workspace" };

export default async function Pro() {
  const business = await getOwnBusiness();
  if (!business) return <>
    <WorkspaceHeading title="Welcome to your workspace" description="Set up your business to start taking booking requests." />
    <WorkspacePanel title="Create your booking profile">
      <p>Add your specialty, service area, and time zone. Your profile starts as a private draft.</p>
      <div className="actions"><Link href="/pro/setup" className="button">Start stylist setup</Link><Link href="/pro/settings" className="button secondary">Set up profile</Link></div>
    </WorkspacePanel>
  </>;

  const { timezone } = business;
  const now = new Date();
  const today = localDate(now, timezone);
  const [entries, groupEvents] = await Promise.all([stylistBookings(business.id), readGroup("professional")]);
  const agenda = entries.filter(entry => isAppointment(entry) && intersectsDay(entry, today, timezone));
  const groups = groupEvents.filter(group => localDate(group.start, timezone) === today && (group.status === "confirmed" || group.status === "completed"));
  const requests = entries.filter(entry => entry.status === "requested").toReversed();
  const waiting = entries.filter(entry => entry.status === "awaiting_confirmation" || entry.alternate).toReversed();
  const attention = [...requests, ...waiting].slice(0, 5);
  const upcoming = entries.filter(entry => entry.status === "confirmed" && localDate(entry.start, timezone) > today).slice(0, 5);
  const payments = await stylistPayments([...agenda, ...attention, ...upcoming]);
  const date = new Intl.DateTimeFormat("en-US", { timeZone: timezone, dateStyle: "full" }).format(now);
  const publicPage = business.status === "published" && business.visibility !== "invite_only";
  return <>
    <WorkspaceHeading title={`Hello, ${business.professional_name}`} eyebrow={date} description={business.name}>
      <Link className="button" href={business.status === "published" && business.visibility === "invite_only" ? "/pro/invites" : "/pro/booking-page"}>
        {business.status === "published" && business.visibility === "invite_only" ? "Invite a client" : "My Booking Page"}
      </Link>
      {publicPage && <ShareLink path={`/book/${business.slug}`} />}
    </WorkspaceHeading>
    <div className="ws-split">
      <WorkspacePanel title="Today’s agenda" action={<TextLink href="/pro/calendar">Open calendar</TextLink>}>
        {agenda.length ? <BookingList entries={agenda} timezone={timezone} payments={payments} />
          : !groups.length && <EmptyState title="Your day is clear" description="Scheduled appointments will appear here." />}
        {!!groups.length && <GroupsList groups={groups} />}
      </WorkspacePanel>
      <WorkspacePanel title="Requests to review" action={<TextLink href="/pro/requests">View requests</TextLink>}>
        {attention.length ? <BookingList entries={attention} timezone={timezone} payments={payments} showDate />
          : <EmptyState title="You’re caught up" description="New requests and outstanding quotes will appear here." icon="requests" />}
      </WorkspacePanel>
    </div>
    <div className="ws-split">
      <WorkspacePanel title="Upcoming appointments">
        {upcoming.length ? <BookingList entries={upcoming} timezone={timezone} payments={payments} showDate />
          : <EmptyState title="No upcoming appointments" description="Future confirmed appointments will appear here." />}
      </WorkspacePanel>
      {business.status === "draft" ? <WorkspacePanel title="Booking page"><p className="status">Draft</p><Link className="button" href="/pro/setup">Continue setup</Link></WorkspacePanel> : <WorkspacePanel title="Booking profile">
        <p>Status <strong className="status">{business.status}</strong></p>
        <TextLink href="/pro/booking-page">Manage booking page</TextLink>
      </WorkspacePanel>}
    </div>
  </>;
}
