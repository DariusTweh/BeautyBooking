import type { Metadata } from "next";
import Link from "next/link";
import { RemoveScheduleWindow, ScheduleWindowForm, SchedulingSettingsForm } from "@/components/scheduling-forms";
import { localDate, wallTime } from "@/lib/booking-format";
import { getOwnBusiness, requireIdentity } from "@/lib/session";

export const metadata: Metadata = { title: "Manage availability" };
const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export default async function Availability() {
  const business = await getOwnBusiness();
  const { client } = await requireIdentity();
  if (!business || business.status === "suspended") return <>
    <h1>Availability</h1><p>Availability is unavailable for this workspace.</p>
    <Link href="/pro/settings" className="button secondary">Profile settings</Link>
  </>;
  const [rules, exceptions, settings] = await Promise.all([
    client.from("availability_rules").select("*").eq("business_id", business.id).order("weekday").order("opens"),
    client.from("availability_exceptions").select("*").eq("business_id", business.id).order("local_date"),
    client.from("booking_settings").select("*").eq("business_id", business.id).maybeSingle(),
  ]);
  if (rules.error || exceptions.error || settings.error) throw new Error("Couldn't load your availability.");
  const today = localDate(new Date(), business.timezone);
  return <>
    <Link className="back-link" href="/pro/calendar">← Back to calendar</Link>
    <div><h1>Availability</h1><p className="muted">Hours are in {business.timezone.replaceAll("_", " ")}. Existing holds and confirmed appointments keep their time.</p></div>
    <section className="panel stack">
      <h2>Weekly hours</h2>
      {!rules.data.length && <p className="muted">Add hours before customers can choose a time.</p>}
      {rules.data.map((rule) => <div key={rule.id} className="booking-summary result">
        <p>{weekdays[rule.weekday]} · {wallTime(rule.opens)} to {wallTime(rule.closes)}</p>
        <RemoveScheduleWindow id={rule.id} rule />
      </div>)}
      <ScheduleWindowForm weekday today={today} />
    </section>
    <section className="panel stack">
      <h2>Date exceptions</h2>
      <p className="muted">Replace weekly hours for a date or block the full day. An exception also overrides overnight hours carried into that date.</p>
      {!exceptions.data.length && <p className="muted">No date exceptions.</p>}
      {exceptions.data.map((exception) => <div key={exception.id} className="booking-summary result">
        <p>{exception.local_date} · {exception.closed ? "Closed" : `${wallTime(exception.opens)} to ${wallTime(exception.closes)}`}</p>
        <RemoveScheduleWindow id={exception.id} rule={false} />
      </div>)}
      <ScheduleWindowForm weekday={false} today={today} />
    </section>
    <section className="panel stack">
      <h2 id="booking-policies" tabIndex={-1}>Quote and cancellation settings</h2>
      <p className="muted">New quotes use these terms. Online cancellation is available before the appointment starts.</p>
      <SchedulingSettingsForm hold={settings.data?.hold_minutes} terms={settings.data?.cancellation_terms} />
    </section>
  </>;
}
