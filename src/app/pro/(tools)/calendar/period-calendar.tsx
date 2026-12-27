import Form from "next/form";
import Link from "next/link";
import { addDays, localDate, wallTime } from "@/lib/booking-format";
import { bookingDate } from "@/lib/booking-validation";
import { statusLabels } from "@/lib/bookings";
import { getOwnBusiness, requireIdentity } from "@/lib/session";
import { readGroup } from "@/lib/group-booking";
import { GroupsList } from "@/components/group-dashboard";
import { BookingBadge, BookingList } from "@/components/workspace/booking-list";
import { EmptyState, TextLink, WorkspaceHeading, WorkspacePanel } from "@/components/workspace/ui";
import { stylistBookings, stylistPayments } from "@/lib/stylist-bookings";
import { calendarDate, calendarDays, intersectsDay, minuteInDay, moveMonth, weekStart, workingWindows } from "@/lib/workspace-calendar";
import { duration, money } from "@/lib/format";

const modes = ["month", "week", "day"] as const;
const scheduledStatuses = ["confirmed", "in_progress", "completed", "awaiting_confirmation"] as const;

export async function PeriodCalendar({ searchParams }: { searchParams: Promise<{ date?: string; view?: string; status?: string; service?: string }> }) {
  const business = await getOwnBusiness();
  if (!business) return <>
    <WorkspaceHeading title="Calendar" />
    <WorkspacePanel title="Set up your workspace"><Link className="fv-action" href="/pro/setup">Start stylist setup</Link></WorkspacePanel>
  </>;
  const timezone = business.timezone;
  const [{ client }, query, groups, entries] = await Promise.all([
    requireIdentity(), searchParams, readGroup("professional"), stylistBookings(business.id),
  ]);
  const today = localDate(new Date(), timezone);
  const parsed = bookingDate.safeParse(query.date);
  const day = parsed.success && parsed.data >= "1900-01-01" && parsed.data <= "9998-12-31" ? parsed.data : today;
  const mode = modes.find(item => item === query.view) ?? "month";
  const state = scheduledStatuses.find(item => item === query.status);
  const availableServices = [...new Set(entries.map(entry => entry.request.service_name))].sort();
  const service = availableServices.find(item => item === query.service);
  const booked = entries.filter(entry =>
    (state ? entry.status === state : scheduledStatuses.some(item => item === entry.status)) &&
    (!service || entry.request.service_name === service));
  const start = mode === "month" ? weekStart(day.slice(0, 7) + "-01") : mode === "week" ? weekStart(day) : day;
  const days = calendarDays(start, mode === "month" ? 42 : mode === "week" ? 7 : 1);
  const dateGroups = groups.filter(group => group.status !== "declined" && group.status !== "cancelled");
  const selectedGroups = dateGroups.filter(group => localDate(group.start, timezone) === day);
  const byDay = new Map(days.map(date => [date, booked.filter(entry => intersectsDay(entry, date, timezone))]));
  const agenda = byDay.get(day) ?? [];
  const [rules, exceptions, payments] = await Promise.all([
    client.from("availability_rules").select("*").eq("business_id", business.id),
    client.from("availability_exceptions").select("*").eq("business_id", business.id).gte("local_date", addDays(start, -1)).lte("local_date", days.at(-1)!),
    stylistPayments(agenda),
  ]);
  if (rules.error || exceptions.error) throw new Error("Couldn't load working hours.");
  const windows = new Map(days.map(date => [date, workingWindows(date, rules.data, exceptions.data)]));
  const period = mode === "month" ? calendarDate(day, { month: "long", year: "numeric" })
    : mode === "week" ? `${calendarDate(start, { month: "short", day: "numeric" })} – ${calendarDate(days[6], { month: "short", day: "numeric", year: "numeric" })}`
      : calendarDate(day, { weekday: "long", month: "short", day: "numeric", year: "numeric" });
  const prev = mode === "month" ? moveMonth(day, -1) : addDays(day, mode === "week" ? -7 : -1);
  const next = mode === "month" ? moveMonth(day, 1) : addDays(day, mode === "week" ? 7 : 1);

  function href(date: string, view = mode) {
    const params = new URLSearchParams({ date, view });
    if (state) params.set("status", state);
    if (service) params.set("service", service);
    return `/pro/calendar?${params}`;
  }

  function timeGrid() {
    const occupied = days.flatMap(date => (byDay.get(date) ?? []).map(entry => ({
      from: minuteInDay(entry.start, date, timezone), to: minuteInDay(entry.ends, date, timezone),
    })));
    const open = [...windows.values()].flat();
    const beginning = Math.floor(Math.min(8 * 60, ...occupied.map(item => item.from), ...open.map(item => item[0])) / 60) * 60;
    const end = Math.ceil(Math.max(18 * 60, ...occupied.map(item => item.to), ...open.map(item => item[1])) / 60) * 60;
    const hours = (end - beginning) / 60;
    const position = (minute: number) => (minute - beginning) * 1.05;
    return <div className="fv-timegrid" style={{ gridTemplateColumns: `4rem repeat(${days.length}, minmax(0,1fr))` }}>
      <div className="fv-time-labels" aria-hidden="true">
        <div className="fv-time-head" />
        {Array.from({ length: hours }, (_, index) => <span key={index}>{wallTime(beginning + index * 60)}</span>)}
      </div>
      {days.map(date => {
        const candidates = byDay.get(date) ?? [];
        const laneEnds: number[] = [];
        const positioned = candidates.map(entry => {
          const top = position(minuteInDay(entry.start, date, timezone));
          const bottom = Math.max(top + 36, position(minuteInDay(entry.ends, date, timezone)));
          const free = laneEnds.findIndex(value => value <= top);
          const lane = free < 0 ? laneEnds.length : free;
          laneEnds[lane] = bottom;
          return { entry, top, bottom, lane };
        });
        return <div className="fv-time-day" key={date}>
          <Link className="fv-time-head" aria-current={date === day ? "date" : undefined} href={href(date)}>{calendarDate(date, { weekday: "short", day: "numeric" })}</Link>
          <div className="fv-time-body" style={{ height: hours * 63 }}>
            {windows.get(date)?.map(([from, to], index) => <div key={index} aria-hidden="true" className="fv-time-open" style={{ top: position(from), height: position(to) - position(from) }} />)}
            {positioned.map(({ entry, top, bottom, lane }) =>
              <Link key={entry.request.id} className="fv-time-event" href={`/pro/appointments/${entry.request.id}`}
                aria-label={`${entry.request.service_name}, ${entry.client}, ${duration(entry.minutes)}, ${money(entry.amount)}, ${statusLabels[entry.status]}`}
                style={{ top, height: Math.min(bottom - top, hours * 63 - top), width: `${100 / laneEnds.length}%`, left: `${lane * 100 / laneEnds.length}%` }}>
                <strong>{entry.request.service_name}</strong><small>{entry.client} · {duration(entry.minutes)} · {money(entry.amount)}</small>
                <BookingBadge status={entry.status} />
              </Link>)}
          </div>
        </div>;
      })}
    </div>;
  }

  return <>
    <WorkspaceHeading title="Calendar" description={`Times in ${timezone.replaceAll("_", " ")}.`}>
      <Link className="fv-action fv-action--secondary" href={`/pro/calendar?date=${day}`}>Agenda</Link>
      <Link className="fv-action fv-action--secondary" href="/pro/calendar/availability">Manage availability</Link>
      <Link className="fv-action" href="/pro/calendar/manual/new">Add appointment</Link>
      <Link className="fv-action fv-action--secondary" href={business.status === "published" && business.visibility === "invite_only" ? "/pro/invites" : "/pro/booking-page"}>Share booking access</Link>
    </WorkspaceHeading>
    <WorkspacePanel title={period}>
      <div className="fv-calendar-toolbar">
        <nav className="fv-tabs" aria-label="Calendar period">
          <Link href={href(prev)} aria-label={`Previous ${mode}`}>‹</Link><Link href={href(today)}>Today</Link><Link href={href(next)} aria-label={`Next ${mode}`}>›</Link>
        </nav>
        <nav className="fv-tabs" aria-label="Calendar view">
          {modes.map(view => <Link key={view} aria-current={view === mode ? "page" : undefined} href={href(day, view)}>{view[0].toUpperCase() + view.slice(1)}</Link>)}
        </nav>
      </div>
      <Form action="/pro/calendar" className="fv-calendar-filters" key={`${day}-${state}-${service}`}>
        <input type="hidden" name="view" value={mode} />
        <div className="field"><label htmlFor="agenda-date">Calendar date</label><input id="agenda-date" type="date" name="date" min="1900-01-01" max="9998-12-31" defaultValue={day} required /></div>
        <div className="field"><label htmlFor="calendar-status">Status</label><select id="calendar-status" name="status" defaultValue={state ?? ""}><option value="">All scheduled</option>
          {scheduledStatuses.map(value => <option key={value} value={value}>{statusLabels[value]}</option>)}</select></div>
        <div className="field"><label htmlFor="calendar-service">Service</label><select id="calendar-service" name="service" defaultValue={service ?? ""}><option value="">All services</option>
          {availableServices.map(value => <option key={value} value={value}>{value}</option>)}</select></div>
        <button className="fv-action fv-action--secondary">Show agenda</button>
      </Form>
      {mode === "month" ? <div className="fv-month">
        {days.slice(0, 7).map(date => <span key={date} className="fv-weekday">{calendarDate(date, { weekday: "short" })}</span>)}
        {days.map(date => {
          const items = byDay.get(date)?.length ?? 0;
          const groupCount = !state && !service ? dateGroups.filter(group => localDate(group.start, timezone) === date).length : 0;
          const count = items + groupCount;
          return <Link key={date} href={href(date)} aria-current={date === day ? "date" : undefined} data-outside={date.slice(0, 7) !== day.slice(0, 7)}
            aria-label={`${calendarDate(date, { dateStyle: "full" })}, ${count} scheduled`}>
            <span>{Number(date.slice(-2))}</span>{count > 0 && <small>{count}<span className="fv-count-label"> scheduled</span></small>}
          </Link>;
        })}
      </div> : <>
        {timeGrid()}
        {mode === "week" && <nav className="fv-tabs fv-mobile-days" aria-label="Select a day">
          {days.map(date => <Link key={date} href={href(date)} aria-current={date === day ? "date" : undefined}>{calendarDate(date, { weekday: "short", day: "numeric" })}</Link>)}
        </nav>}
      </>}
    </WorkspacePanel>
    <WorkspacePanel title={day === today ? "Today’s agenda" : calendarDate(day, { weekday: "long", month: "long", day: "numeric" })}
      action={<TextLink href="/pro/requests">View requests</TextLink>}>
      <p className="muted small">{windows.get(day)?.length
        ? `Working hours · ${windows.get(day)?.map(([from, to]) => `${wallTime(from)}–${to === 1440 ? "midnight" : wallTime(to)}`).join(", ")}`
        : "No working hours for this date."}</p>
      {agenda.length ? <BookingList entries={agenda} timezone={timezone} payments={payments} />
        : <EmptyState title="No scheduled appointments" description="Confirmed appointments and active quote holds will appear here." />}
      {!state && !service && selectedGroups.length > 0 && <div className="stack"><h3>Group events on this date</h3><GroupsList groups={selectedGroups} /></div>}
      <div className="actions"><TextLink href="/pro/groups">Manage group bookings</TextLink><TextLink href="/pro/invites">Manage invitations</TextLink></div>
    </WorkspacePanel>
  </>;
}
