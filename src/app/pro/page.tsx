import type { Metadata } from "next";
import Link from "next/link";
import { StylistChecklist } from "@/components/stylist-checklist";
import { BookingList } from "@/components/workspace/booking-list";
import { ShareLink } from "@/components/workspace/share-link";
import { EmptyState, Metric, TextLink, WorkspaceHeading, WorkspacePanel } from "@/components/workspace/ui";
import { addDays, localDate } from "@/lib/booking-format";
import { money } from "@/lib/format";
import { getOwnBusiness } from "@/lib/session";
import { readGroup } from "@/lib/group-booking";
import { GroupsList } from "@/components/group-dashboard";
import { isAppointment, stylistBookings, stylistPayments } from "@/lib/stylist-bookings";
import { sandboxConfig } from "@/lib/stripe-sandbox/config";
import { loadEarnings } from "@/lib/stripe-sandbox/earnings";
import { calendarDate, calendarDays, intersectsDay } from "@/lib/workspace-calendar";

export const metadata: Metadata = { title: "Professional workspace" };

async function overviewEarnings(business: string, today: string) {
  try {
    const config = sandboxConfig();
    return config ? await loadEarnings(config, business, { trendSince: addDays(today, -7) }) : null;
  } catch {
    return null;
  }
}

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
  const [entries, groupEvents, earnings] = await Promise.all([stylistBookings(business.id), readGroup("professional"), overviewEarnings(business.id, today)]);
  const agenda = entries.filter(entry => isAppointment(entry) && intersectsDay(entry, today, timezone));
  const groups = groupEvents.filter(group => localDate(group.start, timezone) === today && (group.status === "confirmed" || group.status === "completed"));
  const requests = entries.filter(entry => entry.status === "requested").toReversed();
  const waiting = entries.filter(entry => entry.status === "awaiting_confirmation" || entry.alternate).toReversed();
  const attention = [...requests, ...waiting].slice(0, 5);
  const upcoming = entries.filter(entry => entry.status === "confirmed" && localDate(entry.start, timezone) > today).slice(0, 5);
  const payments = await stylistPayments([...agenda, ...attention, ...upcoming]);
  const date = new Intl.DateTimeFormat("en-US", { timeZone: timezone, dateStyle: "full" }).format(now);
  const publicPage = business.status === "published" && business.visibility !== "invite_only";
  const inTransit = earnings?.inTransit;
  const serviceCounts = new Map<string, number>();
  for (const entry of entries) {
    const day = localDate(entry.start, timezone);
    if (entry.status === "completed" && day >= addDays(today, -29) && day <= today) {
      const name = entry.request.service_name;
      serviceCounts.set(name, (serviceCounts.get(name) ?? 0) + 1);
    }
  }
  const top = [...serviceCounts].sort((a, b) => b[1] - a[1]).slice(0, 4);

  const weekly = calendarDays(addDays(today, -6), 7).map(day => ({
    day, amount: earnings?.trend.filter(item => localDate(item.recorded_at, timezone) === day).reduce((sum, item) => sum + item.amount, 0) ?? 0,
  }));
  const peak = Math.max(...weekly.map(item => item.amount));
  return <>
    <WorkspaceHeading title={`Hello, ${business.professional_name}`} eyebrow={date} description={business.name}>
      <Link className="button" href={business.status === "published" && business.visibility === "invite_only" ? "/pro/invites" : "/pro/booking-page"}>
        {business.status === "published" && business.visibility === "invite_only" ? "Invite a client" : "My Booking Page"}
      </Link>
      {publicPage && <ShareLink path={`/book/${business.slug}`} />}
    </WorkspaceHeading>
    <div className="ws-metrics">
      <Metric label="Appointments today" value={agenda.length + groups.length} icon="calendar" note="Scheduled individual and group visits" />
      <Metric label="Requests to quote" value={requests.length} icon="requests" note="Open requests awaiting your response" />
      <Metric label="Released funds" value={earnings ? money(earnings.available) : "—"} icon="earnings" note={earnings ? "Before payout eligibility checks" : "Sandbox balance unavailable"} />
      <Metric label="Pending settlement" value={earnings ? money(earnings.pending) : "—"} icon="clock" note={inTransit ? `${money(inTransit)} in transit to bank` : "Service funds pending release"} />
    </div>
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
      {business.status === "draft" ? <StylistChecklist business={business} /> : <WorkspacePanel title="Booking profile">
        <p>Status <strong className="status">{business.status}</strong></p>
        <TextLink href="/pro/booking-page">Manage booking page</TextLink>
      </WorkspacePanel>}
    </div>
    {peak > 0 && <WorkspacePanel title="Weekly earnings" action={<TextLink href="/pro/earnings">View earnings</TextLink>}>
      <p className="muted small">Net individual service proceeds transferred, grouped by payment date.</p>
      <ul className="unlisted ws-trend">{weekly.map(({ day, amount }) => <li key={day}>
        <strong>{calendarDate(day, { weekday: "short" })}</strong>
        <span className="ws-trend-track" aria-hidden="true"><span style={{ width: `${amount / peak * 100}%` }} /></span>
        <span>{money(amount)}</span>
      </li>)}</ul>
    </WorkspacePanel>}
    {!!top.length && <WorkspacePanel title="Most-booked services">
      <p className="muted small">Completed individual appointments in the last 30 days</p>
      <ul className="unlisted ws-bookings">{top.map(([name, count]) => <li className="ws-client-row" key={name}><strong>{name}</strong><span>{count} completed</span></li>)}</ul>
    </WorkspacePanel>}
  </>;
}
