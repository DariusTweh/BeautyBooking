import { StudioRecovery } from "@/components/waitlist";
import { AveeyaAction, EmptyState, PageHeading, SectionHeading } from "@/components/favored/ui";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { PeriodCalendar } from "./period-calendar";
import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { addDays, bookingTime, localDate } from "@/lib/booking-format";
import { bookingDate } from "@/lib/booking-validation";
import { bookingStatus, statusLabels } from "@/lib/bookings";
import { getOwnBusiness, requireIdentity } from "@/lib/session";
import { readGroup } from "@/lib/group-booking";
import { GroupsList } from "@/components/group-dashboard";

export const metadata: Metadata = { title: "Professional calendar" };

export default async function Calendar({ searchParams }: { searchParams: Promise<{ date?: string; view?: string; status?: string; service?: string }> }) {
  const business = await getOwnBusiness();
  if (!business) return <>
    <h1>Calendar</h1>
    <section className="fv-card fv-stack">
      <p>Create your business before opening the calendar.</p><Link className="fv-action" href="/pro/settings">Set up profile</Link>
    </section>
  </>;
  const timezone = business.timezone;
  const groupsPromise = readGroup("professional");
  const { client } = await requireIdentity();
  const query = await searchParams;
  const parsed = bookingDate.safeParse(query.date);
  if (query.view === "month" || query.view === "week" || query.view === "day") {
    return <PeriodCalendar searchParams={Promise.resolve(query)} />;
  }
  const requestsOnly = query.view === "requests";
  const today = localDate(new Date(), timezone);
  const day = parsed.success ? parsed.data : today;
  const [result, manual, recovery] = await Promise.all([client.from("booking_requests")
    .select("*, bookings(starts_at), pending:booking_quotes!booking_requests_pending_quote_fk(starts_at, expires_at)")
        .eq("business_id", business.id).order("requested_start", { ascending: false }),
    client.from("manual_appointments").select("id,service_name,starts_at,status,stylist_clients(name)")
      .eq("business_id", business.id)
      .gte("starts_at", `${addDays(day,-1)}T00:00:00Z`).lt("starts_at", `${addDays(day,2)}T00:00:00Z`)
      .order("starts_at"),
    requestsOnly ? null : client.rpc("favored_studio_recovery", { studio_id: business.id }),
  ]);
  if (result.error) throw new Error("Couldn't load the calendar.");
  const manualDay = (manual.data ?? []).filter(item => localDate(item.starts_at, timezone) === day);
  const groups = (await groupsPromise).filter(group => localDate(group.start,timezone)===day && group.status !== "declined" && group.status !== "cancelled");

  const entries = result.data.map((request) => {
    const { pending } = request;
    const eventTime = request.bookings?.starts_at ?? pending?.starts_at ?? request.requested_start;
    return { request, eventTime, status: bookingStatus(request, pending) };
  });
  const pending = entries.filter(({ status }) => status === "requested" || status === "awaiting_confirmation")
    .sort((a, b) => Number(b.status === "requested") - Number(a.status === "requested") || Date.parse(a.eventTime) - Date.parse(b.eventTime));
  const agenda = entries.filter(({ request, eventTime }) => request.bookings && localDate(eventTime, timezone) === day)
    .sort((first, second) => Date.parse(first.eventTime) - Date.parse(second.eventTime));
  const upcoming = entries.filter(({ request, eventTime, status }) => request.bookings && status === "confirmed" &&
    Date.parse(eventTime) > Date.now() && localDate(eventTime, timezone) !== day)
    .sort((first, second) => Date.parse(first.eventTime) - Date.parse(second.eventTime)).slice(0, 8);
  const history = entries.filter(({ request, status }) => !request.bookings && status !== "requested" && status !== "awaiting_confirmation");

  const requestPath = "/pro/requests";
  const dayPath = (date: string) => `/pro/calendar?date=${date}`;
  const dateFormat = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
  const dateLabel = (date: string) => dateFormat.format(new Date(`${date}T12:00:00Z`));
  const days = Array.from({ length: 7 }, (_, index) => addDays(day, index - 3));
  const schedule = [
    ...agenda.map(({ request, eventTime, status }) => ({
      id: request.id, href: `/pro/appointments/${request.id}`, service: request.service_name, time: eventTime,
      meta: "Online booking", status: statusLabels[status], tone: status === "confirmed" ? "confirmed" : undefined,
    })),
    ...manualDay.map(item => ({
      id: item.id, href: `/pro/calendar/manual/${item.id}`, service: item.service_name, time: item.starts_at,
      meta: item.stylist_clients?.name ?? "Manual appointment",
      status: item.status === "no_show" ? "No-show" : item.status,
      tone: item.status === "scheduled" ? "confirmed" : undefined,
    })),
  ].sort((a, b) => Date.parse(a.time) - Date.parse(b.time));

  function list(items: typeof entries, empty: string) {
    return items.length === 0 ? <EmptyState>{empty}</EmptyState> : <ul className="fv-records fv-appointments">
      {items.map(({ request, eventTime, status }) => <li key={request.id}>
        <Link href={`/pro/appointments/${request.id}`} aria-label={request.service_name}>
          <span><strong>{request.service_name}</strong><small>{bookingTime(eventTime, request.timezone)}</small></span>
          <span className="fv-status" data-tone={status === "requested" ? "attention" : status === "confirmed" ? "confirmed" : undefined}>{statusLabels[status]}</span>
          <ChevronRight size={16} aria-hidden />
        </Link>
      </li>)}
    </ul>;
  }

  return <>
    <PageHeading title={requestsOnly ? "Booking requests" : "Calendar"}
      description={requestsOnly ? "Review incoming requests and quotes awaiting client confirmation." : `Calendar dates use ${timezone.replaceAll("_", " ")}.`}
      actions={<AveeyaAction variant="primary-icon" href="/pro/calendar/manual/new">Add appointment</AveeyaAction>} />
    <nav className="fv-tabs" aria-label="Calendar views">
      <Link href={dayPath(day)} aria-current={!requestsOnly ? "page" : undefined}>Agenda</Link>
      <Link href={`/pro/calendar?view=day&date=${day}`}>Day</Link>
      <Link href={`/pro/calendar?view=week&date=${day}`}>Week</Link>
      <Link href={`/pro/calendar?view=month&date=${day}`}>Month</Link>
      <Link href={requestPath} aria-current={requestsOnly ? "page" : undefined}>Booking requests</Link>
    </nav>
    {!requestsOnly && <section className="fv-card fv-stack">
      <SectionHeading title={day === today ? "Today’s agenda" : "Appointments on selected date"} />
      <div className="fv-calendar-controls">
        <p className="fv-calendar-date"><CalendarDays size={19} aria-hidden />{dateLabel(day)}</p>
        <div className="fv-actions">
          <Link className="fv-icon-button" href={dayPath(addDays(day, -7))} aria-label="Previous week"><ChevronLeft size={18} aria-hidden /></Link>
          <AveeyaAction variant="secondary" href={dayPath(today)}>Today</AveeyaAction>
          <Link className="fv-icon-button" href={dayPath(addDays(day, 7))} aria-label="Next week"><ChevronRight size={18} aria-hidden /></Link>
        </div>
      </div>
      <nav className="fv-date-strip" aria-label="Choose an agenda day">
        {days.map(date => <Link href={dayPath(date)} key={date} aria-current={date === day ? "date" : undefined}
          aria-label={dateLabel(date)}>
          <span>{dateLabel(date).slice(0, 3)}</span><strong>{Number(date.slice(-2))}</strong>
        </Link>)}
      </nav>
      <Form action="/pro/calendar" className="fv-actions fv-inline-form" key={day}>
        <div className="fv-field"><label htmlFor="agenda-date">Calendar date</label>
          <input id="agenda-date" type="date" name="date" defaultValue={day} required />
        </div>
        <button className="fv-action fv-action--secondary">Show agenda</button>
      </Form>
      {!schedule.length && !groups.length && <EmptyState>No appointments are scheduled for this date.</EmptyState>}
      {!!schedule.length && <ul className="fv-records fv-appointments">
        {schedule.map(item => <li key={item.id}><Link href={item.href}>
          <span><strong>{item.service}</strong><small>{bookingTime(item.time, timezone)} · {item.meta}</small></span>
          <span className="fv-status" data-tone={item.tone}>{item.status}</span><ChevronRight size={16} aria-hidden />
        </Link></li>)}
      </ul>}
      {manual.error && <p className="fv-feedback fv-error" role="status">Manual appointments are temporarily unavailable.</p>}
      {groups.length > 0 && <div className="fv-stack"><h3>Group events on this date</h3><GroupsList groups={groups} /></div>}
    </section>}
    {recovery && (recovery.error ? <p role="status">Slot recovery is temporarily unavailable.</p> :
      <StudioRecovery business={business.id} data={recovery.data} timezone={timezone} />)}
    <section className="fv-card fv-stack" id="booking-requests">
      <SectionHeading title={requestsOnly ? "Open requests" : "Booking requests"}
        href={requestsOnly ? undefined : requestPath} link="Open request queue" />
      {list(pending, "No open requests.")}
    </section>
    {!requestsOnly && upcoming.length > 0 && <section className="fv-card fv-stack">
      <SectionHeading title="Upcoming appointments" />{list(upcoming, "")}
    </section>}
    {history.length > 0 && <section className="fv-card fv-stack">
      <SectionHeading title="Closed requests" />{list(history, "")}
    </section>}
    <nav className="fv-actions" aria-label="Calendar shortcuts">
      <AveeyaAction variant="link" href="/pro/calendar/availability">Manage availability</AveeyaAction>
      <AveeyaAction variant="link" href="/pro/invites">Manage invitations</AveeyaAction>
      <AveeyaAction variant="link" href="/pro/groups">Manage group bookings</AveeyaAction>
    </nav>
  </>;
}
