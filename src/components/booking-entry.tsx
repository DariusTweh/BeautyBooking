import { randomUUID } from "node:crypto";
import Form from "next/form";
import Link from "next/link";
import { notFound } from "next/navigation";
import { continueAfterSignIn } from "@/app/auth/actions";
import { addDays, localDate, slotTime } from "@/lib/booking-format";
import { bookingDate } from "@/lib/booking-validation";
import { publicSalonLocation } from "@/lib/directory";
import { duration, money } from "@/lib/format";
import { getIdentity } from "@/lib/session";
import { publicClient } from "@/lib/supabase";
import { slug as slugInput } from "@/lib/validation";
import { RequestForm } from "./booking-forms";

export type BookingSearch = { service?: string; date?: string };

export async function BookingEntry({ slug, search, privateLink = false }: {
  slug: string; search: BookingSearch; privateLink?: boolean;
}) {
  if (!slugInput.safeParse(slug).success) notFound();
  const identity = await getIdentity();
  if (privateLink && !identity.userId) notFound();
  const client = privateLink ? identity.client : publicClient();
  const { data: menu, error } = await client.rpc("booking_menu", { wanted_slug: slug, private_link: privateLink });
  if (error) throw new Error("Couldn't load this booking page.");
  const profile = menu[0];
  if (!profile) notFound();
  const services = menu.filter((entry) => !!entry.service_id);
  const service = services.find((entry) => entry.service_id === search.service) ?? services[0];
  const path = privateLink ? `/book/private/${slug}` : `/book/${slug}`;
  const today = localDate(new Date(), profile.timezone);
  const latest = addDays(today, 90);
  const selectedDate = bookingDate.safeParse(search.date);
  const defaultDay = profile.is_demo ? addDays(today, 1) : today;
  const day = selectedDate.success && selectedDate.data >= today && selectedDate.data <= latest ? selectedDate.data : defaultDay;
  const [result, salonAddress] = await Promise.all([
    service ? client.rpc("booking_slots", {
      wanted_slug: slug, wanted_service: service.service_id, local_day: day, private_link: privateLink,
    }) : null,
    privateLink ? null : publicSalonLocation(slug),
  ]);
  if (result?.error) throw new Error("Couldn't load appointment times.");
  const slots = result?.data ?? [];
  const continuation = service ? `${path}?service=${service.service_id}&date=${day}` : path;

  return <div className="wrap narrow page-space stack">
    {!privateLink && <Link className="back-link" href={`/p/${slug}`}>← Back to profile</Link>}
    <section className="profile-banner">
      {profile.is_demo && <p className="eyebrow">Fictional demo</p>}
      <h1>Booking with {profile.professional_name}</h1>
      <p className="profile-byline">{profile.name} · {profile.city}, {profile.region}</p>
      {salonAddress && <p className="profile-byline">{salonAddress}</p>}
      {services.length>0 && <Link href={`/groups/new/${slug}${privateLink ? "?private=1" : ""}`} className="button secondary">Request a group booking</Link>}
    </section>
    <section className="panel stack" aria-labelledby="request-title">
      <div>
        <h2 id="request-title">Request an appointment</h2>
        <p className="muted">Scheduling only. Review and accept the professional’s quote to confirm your time. No payment is collected here.</p>
      </div>
      {!service ? <p>No services are available to request yet.</p> : <>
        <Form action={path} className="stack" key={`${service.service_id}-${day}`}>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="booking-service">Service</label>
              <select id="booking-service" name="service" defaultValue={service.service_id}>
                {services.map((entry) => <option key={entry.service_id} value={entry.service_id}>{entry.service_name}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="booking-date">Appointment date</label>
              <input id="booking-date" type="date" name="date" min={today} max={latest} defaultValue={day} required />
            </div>
          </div>
          <button className="button secondary">Show times</button>
        </Form>
        <div className="booking-summary">
          <strong>{service.service_name}</strong>
          <p>{duration(service.duration_minutes)} · {money(service.labor_cents + service.materials_cents)} listed service price</p>
          {service.description && <p>{service.description}</p>}
          <p className="muted small">Times in {profile.timezone.replaceAll("_", " ")}.</p>
        </div>
        {!slots.length ? <p role="status">No available times on this date. Try another date or service.</p>
          : identity.userId ? <RequestForm slug={slug} service={service.service_id} slots={slots}
            timezone={profile.timezone} privateLink={privateLink} requestKey={randomUUID()} />
            : <div className="stack">
              <section aria-labelledby="available-times" className="stack">
                <h3 id="available-times">Available times</h3>
                <ul className="slot-grid slot-preview-list">
                  {slots.map(({ starts_at }) =>
                    <li className="slot-preview" key={starts_at}>{slotTime(starts_at, profile.timezone)}</li>)}
                </ul>
              </section>
              <p>Sign in or confirm your email to select a time and send a request.</p>
              <form action={continueAfterSignIn.bind(null, continuation)}><button className="button">Sign in to request</button></form>
            </div>}
      </>}
    </section>
  </div>;
}
