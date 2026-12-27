import type { Metadata } from "next";
import Link from "next/link";
import Form from "next/form";
import { RemoveScheduleException, ScheduleWindowForm, SchedulingSettingsForm } from "@/components/scheduling-forms";
import { addDays, localDate, slotTime, wallTime } from "@/lib/booking-format";
import { getOwnBusiness, requireIdentity } from "@/lib/session";
import { bookingDate } from "@/lib/booking-validation";
import { duration } from "@/lib/format";
import { ScheduleTimezone, TimeOff, WeeklyHours } from "@/components/weekly-hours";
import { suggestedScheduleZone } from "@/lib/stylist-setup";
import { weeklyServiceFit } from "@/lib/weekly-service-fit";

export const metadata: Metadata = { title: "Manage availability" };

export default async function Availability({ searchParams }: { searchParams: Promise<{ sampleService?: string; sampleDate?: string }> }) {
  const business = await getOwnBusiness();
  const { client } = await requireIdentity();
  if (!business || business.status === "suspended") return <>
    <h1>Availability</h1><p>Availability is unavailable for this workspace.</p>
    <Link href="/pro/settings" className="button secondary">Profile settings</Link>
  </>;
  const [rules, exceptions, settings, services] = await Promise.all([
    client.from("availability_rules").select("*").eq("business_id", business.id).order("weekday").order("opens"),
    client.from("availability_exceptions").select("*").eq("business_id", business.id).order("local_date"),
    client.from("booking_settings").select("*").eq("business_id", business.id).maybeSingle(),
    client.from("services").select("id,name,duration_minutes,buffer_minutes").eq("business_id", business.id).eq("active", true).order("created_at"),
  ]);
  if (rules.error || exceptions.error || settings.error || services.error) throw new Error("Couldn't load your availability.");
  const today = localDate(new Date(), business.timezone);
  const latest = addDays(today, 90);
  const query = await searchParams;
  const selectedService = services.data.find(({ id }) => id === query.sampleService);
  const enteredDate = bookingDate.safeParse(query.sampleDate);
  const sampleDate = enteredDate.success && enteredDate.data >= today && enteredDate.data <= latest
    ? enteredDate.data : today;
  const fitsWeekly = weeklyServiceFit(rules.data, services.data);
  const tooLong = services.data.filter((_, index) => !fitsWeekly[index]);
  const sample = selectedService ? await client.rpc("stylist_example_slots", {
    wanted_service: selectedService.id, local_day: sampleDate,
  }) : null;
  const suggestion = suggestedScheduleZone(business.city, business.region);
  const weekly = rules.data.map(({ weekday, opens, closes }) => ({ weekday, opens, closes }))
    .sort((a, b) => a.weekday - b.weekday || a.opens - b.opens || a.closes - b.closes);

  return <>
    <header className="workspace-heading">
      <div><h1>Availability</h1><p className="muted">Schedule time zone · {business.timezone.replaceAll("_", " ")}</p></div>
      {business.status === "draft" && <Link className="button secondary" href="/pro/setup">Resume setup</Link>}
    </header>
    <section className="panel stack">
      <h2>Weekly hours</h2>
      {suggestion && suggestion !== business.timezone && <p role="status">
        Your business is in {business.city}, {business.region}. Review your schedule time zone. The local time zone is {suggestion}.
      </p>}
      <details open={!!suggestion && suggestion !== business.timezone || undefined}><summary>Change schedule time zone</summary>
        <div className="details-body"><ScheduleTimezone key={business.timezone} timezone={business.timezone}
          suggested={suggestion} timezones={[...new Set(["UTC", business.timezone, ...Intl.supportedValuesOf("timeZone")])]} /></div>
      </details>
      <WeeklyHours key={business.timezone} rules={weekly} timezone={business.timezone} />
    </section>
    <section className="panel stack" aria-labelledby="example-times">
      <h2 id="example-times">Check appointment times</h2>
      <p>Appointment time includes the service duration and its buffer. Date exceptions can change the available times below.</p>
      {!services.data.length ? <Link href="/pro/services">Add an active service to check appointment times</Link> : <>
        {rules.data.length > 0 && tooLong.length > 0 && <div className="booking-summary">
          <p>The following services don’t fit your recurring hours:</p>
          <ul>{tooLong.map((service) => <li key={service.id}>{service.name} · {duration(service.duration_minutes + service.buffer_minutes)} including buffer</li>)}</ul>
          <p>Add a longer window above or <Link href="/pro/services">edit the service duration or buffer</Link>.</p>
        </div>}
        <Form action="/pro/calendar/availability#example-times" className="stack">
          <div className="form-grid">
            <div className="field">
              <label htmlFor="sample-service">Service to check</label>
              <select id="sample-service" name="sampleService" defaultValue={selectedService?.id ?? services.data[0].id}>
                {services.data.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="sample-date">Date to check</label>
              <input type="date" id="sample-date" name="sampleDate" min={today} max={latest} defaultValue={sampleDate} required />
            </div>
          </div>
          <button className="button secondary">Check times</button>
        </Form>
        {sample?.error ? <p role="status">Couldn’t load times. Try again.</p> : sample && <div role="status">
          <p>{sample.data.length ? "Example start times" : "No times fit this service on that date. Try another day or adjust your hours."}</p>
          {!!sample.data.length && <ul className="slot-grid slot-preview-list">
            {sample.data.map(({ starts_at }) => <li className="slot-preview" key={starts_at}>{slotTime(starts_at, business.timezone)}</li>)}
          </ul>}
        </div>}
      </>}
    </section>
    <section className="panel stack">
      <h2>Time off and date exceptions</h2>
      <details><summary>Block a date range</summary><div className="details-body"><TimeOff today={today} timezone={business.timezone} /></div></details>
      <p className="muted">Replace weekly hours for a date or block the full day. An exception also overrides overnight hours carried into that date.</p>
      {!exceptions.data.length && <p className="muted">No date exceptions.</p>}
      {exceptions.data.map((exception) => <div key={exception.id} className="booking-summary result">
        <p>{exception.local_date} · {exception.closed ? "Closed" : `${wallTime(exception.opens)} to ${wallTime(exception.closes)}`}</p>
        <RemoveScheduleException id={exception.id} />
      </div>)}
      <details><summary>Change hours for a date</summary><div className="details-body"><ScheduleWindowForm today={today} /></div></details>
    </section>
    <section className="panel stack">
      <h2 id="booking-policies" tabIndex={-1}>Quote and cancellation settings</h2>
      <p>Tell clients how to request a new time, when they can cancel, and how you handle missed appointments. Either participant can cancel online before the appointment starts.</p>
      <p className="muted">Your terms appear on new quotes. Editing them here leaves previously sent quotes and payment rules intact.</p>
      <SchedulingSettingsForm hold={settings.data?.hold_minutes} terms={settings.data?.cancellation_terms} />
    </section>
  </>;
}
