import Link from "next/link";
import { updateRecoverySettings, updateWaitlist } from "@/app/waitlist-actions";
import { bookingTime } from "@/lib/booking-format";
import type { Json } from "@/lib/database.types";
import { money } from "@/lib/format";
import { policyObject } from "@/lib/stylist-policy";
import { EmptyState, SectionHeading } from "./favored/ui";
import { OperationalForm } from "./operational-forms";

function inputTime(value: unknown) {
  if (typeof value !== "number" || value === 1440 || value === 0) return undefined;
  return [Math.floor(value / 60), value % 60].map(part => String(part).padStart(2, "0")).join(":");
}

export function WaitlistForm({ service, extras, today, maxDate, day, preference }: {
  service: string; extras: string[]; today: string; maxDate: string; day: string;
  preference?: Record<string, Json | undefined>;
}) {
  const initialStart = typeof preference?.from === "string" && preference.from >= today ? preference.from : day;
  const initialEnd = typeof preference?.to === "string" && preference.to >= initialStart ? preference.to : initialStart;
  return <OperationalForm action={updateWaitlist.bind(null, service, "save", extras)}
    label={preference ? "Save preferences" : "Join waitlist"}>
    <div className="fv-form-grid">
      <label className="fv-field">First preferred date<input name="from" type="date" min={today} max={maxDate} defaultValue={initialStart} required /></label>
      <label className="fv-field">Last preferred date<input name="to" type="date" min={today} max={maxDate} defaultValue={initialEnd} required /></label>
      <label className="fv-field">Earliest start (optional)<input name="after" type="time" defaultValue={inputTime(preference?.start)} /></label>
      <label className="fv-field">Latest start (optional)<input name="before" type="time" defaultValue={inputTime(preference?.end)} /></label>
    </div>
    <label className="fv-check"><input name="notify" type="checkbox" defaultChecked={preference?.notify === true} />Email me about matching openings</label>
  </OperationalForm>;
}

export function StudioRecovery({ business, data, timezone }: { business: string; data: Json; timezone: string }) {
  const dashboard = policyObject(data);
  const requests = Array.isArray(dashboard.requests) ? dashboard.requests.map(policyObject) : [];
  const preferences = Array.isArray(dashboard.preferences) ? dashboard.preferences.map(policyObject) : [];
  const openings = Array.isArray(dashboard.openings) ? dashboard.openings.map(policyObject) : [];
  return <section className="fv-card fv-stack" id="slot-recovery">
    <SectionHeading title="Waitlist and slot recovery" />
    {requests.length > 0 && <div className="fv-stack">
      <h3>Rescheduling requests</h3>
      {requests.map(request => <div className="fv-record" key={String(request.id)}>
        <Link href={`/pro/appointments/${request.booking}`}>{String(request.service_name)}</Link>
        <p>Current {bookingTime(String(request.original_start), timezone)}</p>
        <p>Requested {bookingTime(String(request.requested_start), timezone)}</p>
      </div>)}
    </div>}
    <OperationalForm action={updateRecoverySettings.bind(null, business, dashboard.enabled !== true)}
      label={dashboard.enabled === true ? "Pause opening notifications" : "Enable opening notifications"} />
    <details className="fv-stack">
      <summary>Waitlist preferences ({preferences.length})</summary>
      {preferences.length === 0 && <EmptyState>No waitlist preferences yet.</EmptyState>}
      {preferences.map((entry, index) => <div className="fv-record" key={index}>
        <h3>{String(entry.service)} · Client {String(entry.customer_reference)}</h3>
        <p>{typeof entry.duration === "number" ? `${entry.duration} min · ` : ""}{String(entry.date_from ?? "Any date")}{entry.date_to ? ` to ${entry.date_to}` : ""}</p>
        <p>{inputTime(entry.minute_from) ?? "Any start"}{inputTime(entry.minute_to) ? ` to ${inputTime(entry.minute_to)}` : ""} · {entry.notify ? "Email alerts on" : "Email alerts paused"}</p>
      </div>)}
    </details>
    <details className="fv-stack">
      <summary>Recently released openings ({openings.length})</summary>
      {openings.length === 0 && <EmptyState>No released openings yet.</EmptyState>}
      {openings.map(opening => <div className="fv-record" key={String(opening.reservation_id)}>
        <h3>{String(opening.service)} · {bookingTime(String(opening.starts_at), timezone)}</h3>
        <p>{String(opening.matched_count)} compatible entries at release · {String(opening.notices)} notifications queued</p>
        {typeof opening.potential_value === "number" && <p>Potential service value {money(opening.potential_value)}</p>}
        {typeof opening.replacement_booking === "string" && <Link href={`/pro/appointments/${opening.replacement_booking}`}>View replacement appointment</Link>}
        {typeof opening.confirmed_value === "number" && <p>Confirmed replacement value {money(opening.confirmed_value)}</p>}
        {Number(opening.collected_deposit) > 0 && <p>Replacement deposit collected {money(Number(opening.collected_deposit))}</p>}
        {typeof opening.completed_service_value === "number" && <p>Completed service value {money(opening.completed_service_value)}</p>}
        {Number(opening.voluntary_requested) > 0 && <p>Voluntary recovery refunds · {money(Number(opening.voluntary_confirmed))} confirmed
          {Number(opening.voluntary_requested) > Number(opening.voluntary_confirmed) &&
            ` · ${money(Number(opening.voluntary_requested)-Number(opening.voluntary_confirmed))} awaiting reconciliation`}</p>}
      </div>)}
    </details>
  </section>;
}
