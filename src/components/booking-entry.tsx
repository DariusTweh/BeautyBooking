import { randomUUID } from "node:crypto";
import Form from "next/form";
import Link from "next/link";
import { notFound } from "next/navigation";
import { continueAfterSignIn } from "@/app/auth/actions";
import { bookingAddOnOptions, requestedOptionNote } from "@/lib/booking-add-ons";
import { addDays, localDate, slotTime } from "@/lib/booking-format";
import { bookingDate, bookingInstant } from "@/lib/booking-validation";
import { publicSalonLocation } from "@/lib/directory";
import type { Tables } from "@/lib/database.types";
import { menuDetailsInput } from "@/lib/service-templates";
import { duration, money } from "@/lib/format";
import { getIdentity } from "@/lib/session";
import { publicClient } from "@/lib/supabase";
import { slug as slugInput } from "@/lib/validation";
import { RequestForm } from "./booking-forms";
import styles from "./customer-booking.module.css";

export type BookingSearch = { service?: string; date?: string; extra?: string | string[]; edit?: string; time?: string };

const steps = ["Style", "Add-ons & date", "Time & request"];
const dateLabel = (day: string) => new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", weekday: "long", month: "long", day: "numeric",
}).format(new Date(day));

export async function BookingEntry({ slug, search, privateLink = false, preview }: {
  slug: string; search: BookingSearch; privateLink?: boolean; preview?: Tables<"businesses">;
}) {
  if (!slugInput.safeParse(slug).success) notFound();
  const identity = await getIdentity();
  if (privateLink && !identity.userId) notFound();
  const client = privateLink || preview ? identity.client : publicClient();
  const menu = preview ? null : await client.rpc("booking_menu", { wanted_slug: slug, private_link: privateLink });
  if (menu?.error) throw new Error("Couldn't load this booking page.");
  const profile = preview ?? menu?.data?.[0];
  if (!profile) notFound();

  const draftMenu = preview ? await client.from("services").select("*").eq("business_id", preview.id).eq("active", true).order("created_at") : null;
  if (draftMenu?.error) throw new Error("Couldn't load your draft menu.");
  const services = draftMenu?.data?.map(entry => ({
    service_id: entry.id, service_name: entry.name, description: entry.description,
    duration_minutes: entry.duration_minutes, labor_cents: entry.labor_cents, materials_cents: entry.materials_cents,
  })) ?? menu?.data?.filter(entry => !!entry.service_id) ?? [];
  const service = services.find(entry => entry.service_id === search.service);
  const path = preview ? "/pro/setup/preview" : privateLink ? `/book/private/${slug}` : `/book/${slug}`;
  const today = localDate(new Date(), profile.timezone);
  const latest = addDays(today, 90);
  const selectedDate = bookingDate.safeParse(search.date);
  const dateValid = selectedDate.success && selectedDate.data >= today && selectedDate.data <= latest;
  const day = dateValid ? selectedDate.data : profile.is_demo ? addDays(today, 1) : today;
  const details = menuDetailsInput.safeParse(draftMenu?.data?.find(item => item.id === service?.service_id)?.menu_details);
  const draftIds = details.success ? details.data.addonIds ?? [] : [];
  const priced = preview ? draftIds.length
    ? await client.from("service_add_ons").select("id,name,price_cents,duration_minutes").eq("business_id", preview.id).in("id", draftIds).order("name")
    : null
    : service ? await client.rpc("booking_menu_add_ons", {
      wanted_slug: slug, wanted_service: service.service_id, private_link: privateLink,
    }) : null;
  const options = service ? bookingAddOnOptions(service.description, priced?.data ?? []) : [];
  const submitted = new Set(typeof search.extra === "string" ? [search.extra] : search.extra ?? []);
  const selectedExtras = options.filter(option => submitted.has(option.id));
  const selectionChanged = !!service && submitted.size !== selectedExtras.length;
  const stage = !service ? 0 : dateValid && search.edit !== "1" && !selectionChanged ? 2 : 1;
  const [result, salonAddress] = await Promise.all([
    service && stage === 2 ? preview
      ? client.rpc("stylist_example_slots", { wanted_service: service.service_id, local_day: day })
      : client.rpc("booking_slots", { wanted_slug: slug, wanted_service: service.service_id, local_day: day, private_link: privateLink }) : null,
    preview ? preview.public_salon_address : privateLink ? null : publicSalonLocation(slug),
  ]);
  if (result?.error) throw new Error("Couldn't load appointment times.");
  const slots = result?.data ?? [];
  const selectedTime = bookingInstant.safeParse(search.time);
  const availableTime = selectedTime.success
    ? slots.find(slot => Date.parse(slot.starts_at) === Date.parse(selectedTime.data))?.starts_at
    : undefined;
  const params = new URLSearchParams(service ? { service: service.service_id, date: day } : {});
  for (const option of selectedExtras) params.append("extra", option.id);
  const selectionPath = `${path}?${params}`;
  const optionsPath = `${selectionPath}&edit=1`;
  const notes = requestedOptionNote(selectedExtras);

  return <div className={`wrap ${styles.page}`}>
    {preview && <Link className={styles.back} href="/pro/setup">← Back to setup</Link>}
    {!preview && !privateLink && <Link className={styles.back} href={`/p/${slug}`}>← Back to profile</Link>}
    <header className={styles.hero}>
      {profile.is_demo && <p className="eyebrow">Fictional demo</p>}
      <h1>Booking with {profile.professional_name}</h1>
      <p>{profile.name} · {profile.city}, {profile.region}</p>
      {preview && <p>Private preview</p>}
      {salonAddress && <p>{salonAddress}</p>}
    </header>
    <nav aria-label="Booking progress" className={styles.progress}>
      <ol>{steps.map((label, index) => <li key={label} aria-current={stage === index ? "step" : undefined}>
        {index < stage ? <Link href={index === 0 ? path : optionsPath}>{label}</Link> : <span>{label}</span>}
      </li>)}</ol>
    </nav>
    <div className={styles.layout}>
      <section className={styles.step} aria-labelledby="request-title">
        <h2 id="request-title">{stage === 0 ? "Choose your style" : stage === 1 ? "Make it yours" : "Request an appointment"}</h2>
        {stage === 0 && <>
          <p className="muted">Pick one main service. You can request any available extras in the next step.</p>
          {!services.length && <p>No services are available to request yet.</p>}
          <ul className={styles.services}>
            {services.map(item => <li key={item.service_id}>
              <Link className={styles.styleChoice} href={`${path}?service=${item.service_id}`}>
                <span><strong>{item.service_name}</strong><small>{duration(item.duration_minutes)}</small></span>
                <span><strong>{money(item.labor_cents + item.materials_cents)}</strong><span aria-hidden="true">→</span></span>
              </Link>
            </li>)}
          </ul>
          {!preview && !!services.length && <Link className={styles.back} href={`/groups/new/${slug}${privateLink ? "?private=1" : ""}`}>Request a group booking</Link>}
        </>}
        {stage === 1 && service && <>
          <p className="muted">Choose a date for {service.service_name}. Your stylist will review any extras and confirm the price and time in your quote.</p>
          {selectionChanged && <p role="status">Some add-ons have changed. Review the current options below.</p>}
          <Form action={path} className="stack" key={selectionPath}>
            <input type="hidden" name="service" value={service.service_id} />
            {!!options.length && <fieldset className={styles.extras}>
              <legend>Optional add-ons</legend>
              {options.map(option => <label className={styles.extra} key={option.id}>
                <input type="checkbox" name="extra" value={option.id} defaultChecked={submitted.has(option.id)} />
                <span>{option.name}<small>{option.detail ?? "Priced in your quote"}</small></span>
              </label>)}
            </fieldset>}
            <div className="field">
              <label htmlFor="booking-date">Appointment date</label>
              <input id="booking-date" type="date" name="date" min={today} max={latest} defaultValue={day} required />
            </div>
            <button className="button">Show times</button>
          </Form>
        </>}
        {stage === 2 && service && <>
          <p className="muted">{dateLabel(day)} · {profile.timezone.replaceAll("_", " ")}</p>
          <p>Choose a time that works for you. Your appointment is confirmed once you accept the stylist’s quote and pay any required deposit.</p>
          {!slots.length ? <><p role="status">No available times on this date.</p><Link href={optionsPath} className="button secondary">Choose another date</Link></>
            : preview ? <ul className="slot-grid slot-preview-list">{slots.map(({ starts_at }) => <li className="slot-preview" key={starts_at}>{slotTime(starts_at, profile.timezone)}</li>)}</ul>
            : identity.userId ? <RequestForm slug={slug} service={service.service_id} slots={slots} extras={selectedExtras.map(option => option.id)}
              selected={availableTime} notesLimit={notes ? Math.max(0, 1200 - notes.length - 2) : 1200} timezone={profile.timezone} privateLink={privateLink} requestKey={randomUUID()} />
              : <form className="stack" action={continueAfterSignIn.bind(null, selectionPath)}>
                <section aria-labelledby="available-times" className="stack">
                  <h3 id="available-times">Available times</h3>
                  <fieldset className="slot-fieldset">
                    <legend>Preferred time</legend>
                    <div className="slot-grid">{slots.map(({ starts_at }) =>
                      <label className="slot-choice" key={starts_at}>
                        <input type="radio" name="time" value={starts_at} />
                        {slotTime(starts_at, profile.timezone)}
                      </label>)}</div>
                  </fieldset>
                </section>
                <p>Sign in to send your request. We’ll keep your selections.</p>
                <button className="button">Sign in to request</button>
              </form>}
        </>}
      </section>
      <aside className={styles.summary} aria-labelledby="summary-title">
        <h2 id="summary-title">Your appointment</h2>
        {service ? <>
          <div>
            <strong>{service.service_name}</strong>
            <p>{duration(service.duration_minutes)} · {money(service.labor_cents + service.materials_cents)} listed service price</p>
            {service.description && <p>{service.description}</p>}
          </div>
          {stage === 2 && <p>{dateLabel(day)}</p>}
          {!!selectedExtras.length && <div><strong>Requested add-ons</strong>
            <ul>{selectedExtras.map(option => <li key={option.id}>{option.name}</li>)}</ul>
          </div>}
        </> : <p>Choose a style to see its price and duration.</p>}
        <p className={styles.terms}>Your stylist will send the final quote. No payment is collected when you send a request.</p>
      </aside>
    </div>
  </div>;
}
