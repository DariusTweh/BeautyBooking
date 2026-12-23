import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { bookingTime, localDate } from "@/lib/booking-format";
import { bookingDate } from "@/lib/booking-validation";
import { bookingStatus, statusLabels } from "@/lib/bookings";
import { getOwnBusiness, requireIdentity } from "@/lib/session";
import { readGroup } from "@/lib/group-booking";
import { GroupsList } from "@/components/group-dashboard";

export const metadata: Metadata = { title: "Professional calendar" };

export default async function Calendar({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const business = await getOwnBusiness();
  if (!business) return <>
    <h1>Calendar</h1>
    <section className="panel stack">
      <p>Create your business before opening the calendar.</p><Link className="button" href="/pro/settings">Set up profile</Link>
    </section>
  </>;
  const timezone = business.timezone;
  const groupsPromise = readGroup("professional");
  const { client } = await requireIdentity();
  const parsed = bookingDate.safeParse((await searchParams).date);
  const today = localDate(new Date(), timezone);
  const day = parsed.success ? parsed.data : today;
  const result = await client.from("booking_requests")
    .select("*, bookings(starts_at), pending:booking_quotes!booking_requests_pending_quote_fk(starts_at, expires_at)")
    .eq("business_id", business.id).order("requested_start", { ascending: false });
  if (result.error) throw new Error("Couldn't load the calendar.");
  const groups = (await groupsPromise).filter(group => localDate(group.start,timezone)===day && group.status !== "declined" && group.status !== "cancelled");

  const entries = result.data.map((request) => {
    const { pending } = request;
    const eventTime = request.bookings?.starts_at ?? pending?.starts_at ?? request.requested_start;
    return { request, eventTime, status: bookingStatus(request, pending) };
  });
  const pending = entries.filter(({ status }) => status === "requested" || status === "awaiting_confirmation");
  const agenda = entries.filter(({ request, eventTime }) => request.bookings && localDate(eventTime, timezone) === day)
    .sort((first, second) => Date.parse(first.eventTime) - Date.parse(second.eventTime));
  const upcoming = entries.filter(({ request, eventTime, status }) => request.bookings && status === "confirmed" &&
    Date.parse(eventTime) > Date.now() && localDate(eventTime, timezone) !== day)
    .sort((first, second) => Date.parse(first.eventTime) - Date.parse(second.eventTime)).slice(0, 8);
  const history = entries.filter(({ request, status }) => !request.bookings && status !== "requested" && status !== "awaiting_confirmation");

  function list(items: typeof entries, empty: string) {
    return items.length === 0 ? <p className="muted">{empty}</p> : <ul className="unlisted stack">
      {items.map(({ request, eventTime, status }) => <li className="booking-summary" key={request.id}>
        <Link href={`/pro/calendar/${request.id}`}>{request.service_name}</Link>
        <p>{bookingTime(eventTime, timezone)} · {statusLabels[status]}</p>
      </li>)}
    </ul>;
  }

  return <>
    <div><h1>Calendar</h1><p className="muted">Times in {timezone.replaceAll("_", " ")}.</p></div>
    <div className="actions">
      <Link className="button secondary" href="/pro/calendar/availability">Manage availability</Link>
      <Link className="button secondary" href="/pro/invites">Manage invitations</Link>
      <Link className="button secondary" href="/pro/groups">Manage group bookings</Link>
    </div>
    <section className="panel stack">
      <h2>{day === today ? "Today’s agenda" : "Appointments on selected date"}</h2>
      <Form action="/pro/calendar" className="stack" key={day}>
        <div className="field"><label htmlFor="agenda-date">Calendar date</label>
          <input id="agenda-date" type="date" name="date" defaultValue={day} required />
        </div>
        <button className="button secondary">Show agenda</button>
      </Form>
      {list(agenda, "No appointments are scheduled for this date.")}
      {groups.length>0 && <div className="stack"><h3>Group events on this date</h3><GroupsList groups={groups}/></div>}
    </section>
    <section className="panel stack">
      <h2>Booking requests</h2>{list(pending, "No open requests.")}
    </section>
    {upcoming.length > 0 && <section className="panel stack">
      <h2>Upcoming appointments</h2>{list(upcoming, "")}
    </section>}
    {history.length > 0 && <section className="panel stack">
      <h2>Closed requests</h2>{list(history, "")}
    </section>}
  </>;
}
