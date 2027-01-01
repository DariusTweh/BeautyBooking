import { defaultBalanceMethods } from "@/lib/appointment-invoice";
import { optionGroupsInput, validOptionSelection, type OptionGroup } from "@/lib/service-templates";
import { policyObject } from "@/lib/stylist-policy";
import { guidanceLines } from "@/lib/booking-guidance";
import { sandboxInstantTerms } from "@/lib/stripe-sandbox/instant-terms";
import { rowId } from "@/lib/validation";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { bookingAddOns } from "@/lib/booking-add-ons";
import { addDays, localDate, policyDeadlines } from "@/lib/booking-format";
import { bookingDate, bookingInstant } from "@/lib/booking-validation";
import { getIdentity } from "@/lib/session";
import { publicClient } from "@/lib/supabase";
import { slug as slugInput } from "@/lib/validation";
import { BookingWizard, type Day } from "./aveeya/BookingWizard";
import { Container } from "./aveeya/Container";
import "@/components/favored/workspace.css";
import { WaitlistForm } from "./waitlist";
import { CustomerPage } from "./aveeya/CustomerPage";

export type BookingSearch = {
  opening?: string; service?: string; date?: string; time?: string; extra?: string | string[]; step?: string; week?: string;
};
const weekday = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short" });
const dateLabel = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });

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

  const { data: modes,error: modeError } = await client.rpc("booking_service_modes",{wanted_slug:slug,private_link:privateLink});
  if (modeError) throw new Error("Could not check booking modes.");
  const services = menu.filter(item => !!item.service_id).map(item => ({
    id: item.service_id,
    name: item.service_name,
    instant: modes.some(mode=>mode.id===item.service_id && mode.mode==="instant"),
    minutes: item.duration_minutes,
    cents: item.labor_cents + item.materials_cents,
    optionGroups: [] as OptionGroup[],
    extras: bookingAddOns(item.description).map(option=>({ ...option, cents:0, minutes:0 })),
  }));
  const service = services.find(item => item.id === search.service) ?? services[0];
  if (service && (search.service || search.step)) {
    const args = { wanted_slug: slug, wanted_service: service.id, private_link: privateLink };
    const [options, groups] = await Promise.all([
      client.rpc("booking_menu_add_ons", args), client.rpc("booking_menu_option_groups", args),
    ]);
    if (groups.error) throw new Error("Couldn't load service option groups.");
    service.optionGroups = optionGroupsInput.parse(groups.data ?? []);
    if (options.error) throw new Error("Couldn't load available service add-ons.");
    service.extras.push(...options.data.map(item => ({
      id: item.id, name: item.name, cents: item.price_cents, minutes: item.duration_minutes,
    })));
  }
  const path = privateLink ? `/book/private/${slug}` : `/book/${slug}`;
  const today = localDate(new Date(), profile.timezone);
  const lastDate = addDays(today, 90);
  const safeDate = (value: unknown) => {
    const parsed = bookingDate.safeParse(value);
    return parsed.success && parsed.data >= today && parsed.data <= lastDate ? parsed.data : "";
  };
  const date = safeDate(search.date);
  const dayOne = safeDate(search.week) || date || today;
  const requestedStep = (search.step === "options" || search.step === "professional") ? 1 : search.step === "time" ? 2
    : search.step === "details" ? 3 : date && !search.step ? 2 : 0;
  const requestedExtras = new Set(Array.isArray(search.extra) ? search.extra : search.extra ? [search.extra] : []);
  const extras = service?.extras.filter(option => requestedExtras.has(option.id)).map(option => option.id) ?? [];
  const step = !service || extras.length !== requestedExtras.size ? 0
    : requestedStep >= 2 && !validOptionSelection(service.optionGroups, extras) ? 1 : requestedStep;

  const dates = Array.from({ length: 7 }, (_, index) => addDays(dayOne, index)).filter(day => day <= lastDate);
  const days: Day[] = service && step >= 2 ? await Promise.all(dates.map(async key => {
    const result = await client.rpc("booking_slots_priced", {
      wanted_slug: slug, wanted_service: service.id, local_day: key, private_link: privateLink,
      add_ons: extras.filter(id=>service.extras.some(option=>option.id===id && rowId.safeParse(id).success)),
    });
    if (result.error) throw new Error("Couldn't load available times.");
    return {
      key, day: weekday.format(new Date(key)), date: Number(key.slice(-2)), label: dateLabel.format(new Date(key)),
      slots: result.data.map(row => row.starts_at),
    };
  })) : [];
  const selectedDay = days.find(day => day.key === date && day.slots.length) ?? days.find(day => day.slots.length);
  const pickedTime = bookingInstant.safeParse(search.time);
  const opening = rowId.safeParse(search.opening).data;
  const openingValid = opening && service && identity.userId && pickedTime.success
    ? await identity.client.rpc("favored_opening_available", { wanted: opening, service: service.id,
      starts: pickedTime.data, extras: extras.filter(option => rowId.safeParse(option).success) }) : null;
  const time = pickedTime.success && (!opening || !identity.userId || openingValid?.data === true)
    ? selectedDay?.slots.find(slot => Date.parse(slot) === Date.parse(pickedTime.data)) ?? ""
    : "";
  const activeStep = step === 3 && !time ? 2 : step;
  const instantTerms = !privateLink && service?.instant
    ? await sandboxInstantTerms(slug,service.id,activeStep===3)
    : undefined;
  const publishedPolicy = service ? await client.rpc("booking_menu_policy", {
    wanted_slug: slug, wanted_service: service.id, private_link: privateLink,
  }) : null;
  const waitlist = identity.userId && !privateLink && service && activeStep === 2
    ? await identity.client.rpc("favored_customer_waitlist") : null;
  const preference = Array.isArray(waitlist?.data)
    ? waitlist.data.map(policyObject).find(entry => entry.service === service?.id) : undefined;
  const policy=policyObject(publishedPolicy?.data);
  const policyVersions=`${policy.business_policy_version??""}/${policy.service_policy_version??""}`;
  const { data: methods } = await client.rpc("favored_balance_methods", { wanted_slug: slug, private_link: privateLink });
  const location = `${profile.city}, ${profile.region}`;

  return <CustomerPage bookingPath={path} location={location}>
        <section className="pb-[72px] pt-7 md:pb-24 md:pt-12 lg:pb-[120px]">
          <Container className="flex flex-col gap-6 md:gap-10">
            <h1 className="text-[32px] font-light tracking-[-0.03em] md:text-[44px] lg:text-[56px]">Book a visit</h1>
            {opening && activeStep !== 3 && <p role="status">
              This opening is no longer available for the selected service and options. Choose another available time.
            </p>}
            <BookingWizard key={`${activeStep}-${service?.id}-${dayOne}`} step={activeStep} path={path} slug={slug}
              professional={{ name: profile.professional_name, business: profile.name, timezone: profile.timezone }}
              services={services} initial={{ service: service?.id ?? "", date: selectedDay?.key ?? date, time, extras }}
              week={dayOne} days={days} privateLink={privateLink} requestKey={randomUUID()}
              previousWeek={dayOne > today ? [today, addDays(dayOne, -7)].sort().at(-1) : undefined}
              nextWeek={addDays(dayOne, 7) <= lastDate ? addDays(dayOne, 7) : undefined}
              email={identity.email} signedIn={!!identity.userId} guardianAvailable={false} instantTerms={instantTerms} policyVersions={policyVersions} fixedDeposit={typeof policy.deposit_cents==="number" ? policy.deposit_cents : undefined} depositPercent={typeof policy.deposit_percent==="number" ? policy.deposit_percent : undefined} policyLines={guidanceLines(policy)} policyDeadlines={policyDeadlines(policy,time,profile.timezone)} balanceMethods={methods ?? defaultBalanceMethods} />
            {activeStep === 2 && !privateLink && service && identity.userId && <details className="fv-card fv-stack">
              <summary>Join the waitlist for a different time</summary>
              <p>Choose when you’re available for {service.name}. Joining is free. An opening is available until someone books it.</p>
              <WaitlistForm service={service.id} extras={extras.filter(option => rowId.safeParse(option).success)}
                today={today} maxDate={lastDate} day={date || dayOne} preference={preference} />
            </details>}
            {activeStep === 0 && services.length > 0 && <Link className="text-sm text-ink-2 underline"
              href={`/groups/new/${slug}${privateLink ? "?private=1" : ""}`}>Request a group booking</Link>}
          </Container>
        </section>
  </CustomerPage>;
}
