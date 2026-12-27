import Form from "next/form";
import Link from "next/link";
import { addDays, localDate, slotTime } from "@/lib/booking-format";
import { bookingDate } from "@/lib/booking-validation";
import { menuDetailsInput } from "@/lib/service-templates";
import type { Tables } from "@/lib/database.types";
import { duration, money } from "@/lib/format";
import { requireIdentity } from "@/lib/session";

export type BookingSearch = { service?: string; date?: string };

export async function BookingPreview({ search, profile }: { search: BookingSearch; profile: Tables<"businesses"> }) {
  const { client } = await requireIdentity();
  const { data: services, error } = await client.from("services").select("*").eq("business_id", profile.id)
    .eq("active", true).order("display_order", { nullsFirst: false }).order("created_at").order("id");
  if (error) throw new Error("Couldn't load your service menu.");
  const service = services.find((entry) => entry.id === search.service) ?? services[0];
  const path = "/pro/setup/preview";
  const today = localDate(new Date(), profile.timezone);
  const latest = addDays(today, 90);
  const selectedDate = bookingDate.safeParse(search.date);
  const defaultDay = profile.is_demo ? addDays(today, 1) : today;
  const day = selectedDate.success && selectedDate.data >= today && selectedDate.data <= latest ? selectedDate.data : defaultDay;
  const details = menuDetailsInput.safeParse(service?.menu_details);
  const previewAddOns = details.success ? details.data.addonIds ?? [] : [];
  const [result, addons] = await Promise.all([
    service ? client.rpc("stylist_example_slots", { wanted_service: service.id, local_day: day }) : null,
    previewAddOns.length ? client.from("service_add_ons").select("id,name,price_cents,duration_minutes")
      .eq("business_id", profile.id).in("id", previewAddOns).order("name") : null,
  ]);
  if (result?.error || addons?.error) throw new Error("Couldn't load your booking preview.");
  const slots = result?.data ?? [];
  return <div className="fv-stack">
    <Link className="fv-back-link" href={profile.status === "draft" ? "/pro/setup" : "/pro/booking-page"}>
      {profile.status === "draft" ? "← Back to setup" : "← Back to booking page settings"}
    </Link>
    <section className="fv-record">
      {profile.is_demo && <p className="fv-kicker">Fictional demo</p>}
      <h1>Booking with {profile.professional_name}</h1>
      <p className="fv-byline">{profile.name} · {profile.city}, {profile.region}</p>
      {profile.public_salon_address && <p className="fv-byline">{profile.public_salon_address}</p>}
      <p className="fv-muted">Private preview</p>
    </section>
    <section className="fv-card fv-stack" aria-labelledby="request-title">
      <div>
        <h2 id="request-title">Request an appointment</h2>
        <p className="fv-muted">Preview the service menu and available times. This preview cannot send a request.</p>
      </div>
      {!service ? <p>No services are available to request yet.</p> : <>
        <Form action={path} className="fv-stack" key={`${service.id}-${day}`}>
          <div className="fv-form-grid">
            <div className="fv-field">
              <label htmlFor="booking-service">Service</label>
              <select id="booking-service" name="service" defaultValue={service.id}>
                {services.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
              </select>
            </div>
            <div className="fv-field">
              <label htmlFor="booking-date">Appointment date</label>
              <input id="booking-date" type="date" name="date" min={today} max={latest} defaultValue={day} required />
            </div>
          </div>
          <button className="fv-action fv-action--secondary">Show times</button>
        </Form>
        <div className="fv-record">
          <strong>{service.name}</strong>
          <p>{duration(service.duration_minutes)} · {money(service.labor_cents + service.materials_cents)} listed service price</p>
          {service.description && <p>{service.description}</p>}
          <p className="fv-muted fv-small">Times in {profile.timezone.replaceAll("_", " ")}.</p>
        </div>
        {!!addons?.data?.length && <div className="fv-stack">
          <h3>Optional add-ons</h3>
          <ul>{addons.data.map(item => <li key={item.id}>
            {item.name} · {money(item.price_cents)} · +{duration(item.duration_minutes)}
          </li>)}</ul>
        </div>}
        {!slots.length ? <p role="status">No available times on this date. Try another date or service.</p>
          : <div className="fv-stack">
              <section aria-labelledby="available-times" className="fv-stack">
                <h3 id="available-times">Available times</h3>
                <ul className="fv-slots fv-unlisted">
                  {slots.map(({ starts_at }) =>
                    <li className="fv-slot" key={starts_at}>{slotTime(starts_at, profile.timezone)}</li>)}
                </ul>
              </section>
            </div>}
      </>}
    </section>
  </div>;
}
