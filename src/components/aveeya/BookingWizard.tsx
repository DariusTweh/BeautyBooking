"use client";

import { balanceMethodText } from "@/lib/appointment-invoice";

import { LegalConsent } from "@/components/legal-consent";
import { calculatePolicyDeposit } from "@/lib/stylist-policy";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useActionState, useState, useTransition } from "react";
import { ArrowLeft, ArrowRight, Check, Plus } from "lucide-react";
import { makeBookingRequest, startInstantBooking } from "@/app/booking-actions";
import { continueAfterSignIn } from "@/app/auth/actions";
import { rowId } from "@/lib/validation";
import { requestedAddOnNote } from "@/lib/booking-add-on-note";
import { duration } from "@/lib/format";
import { Button } from "./Button";
import { toggleServiceOption, validOptionSelection, type OptionGroup } from "@/lib/service-templates";
import { cn } from "./cn";

const STEPS = ["Service", "Add-ons & options", "Date & time", "Your details"];
const stageNames = ["service", "options", "time", "details"];

export type Service = {
  id: string;
  name: string;
  minutes: number;
  cents: number;
  instant: boolean;
  optionGroups?: OptionGroup[];
  extras: { id: string; name: string; cents: number; minutes: number }[];
};
export type Day = { key: string; day: string; date: number; label: string; slots: string[] };
type Selection = { service: string; date: string; time: string; extras: string[] };
type Props = {
  fixedDeposit?: number;
  depositPercent?: number;
  instantTerms?: string;
  balanceMethods?: string[];
  policyVersions?: string;
  policyLines?: string[];
  policyDeadlines?: {label:string;time:string}[];
  path: string;
  slug: string;
  professional: { name: string; business: string; timezone: string };
  services: Service[];
  initial: Selection;
  step: number;
  days: Day[];
  week: string;
  previousWeek?: string;
  nextWeek?: string;
  requestKey: string;
  privateLink: boolean;
  email?: string;
  signedIn: boolean;
  guardianAvailable: boolean;
};

const price = (cents?: number) => cents === undefined ? "—" : new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
}).format(cents / 100);

const field = "w-full rounded-md border border-line bg-canvas px-4 py-3.5 text-[15px] placeholder:text-ink-3 focus:border-line-strong focus:outline-none";
const choice = "flex cursor-pointer items-center gap-3.5 rounded-md border border-line p-3 has-[:checked]:border-line-strong has-[:checked]:bg-subtle has-[:focus-visible]:outline-2";

function serviceImage(name: string) {
  return /braid|twist|loc/i.test(name) ? "/braids-editorial.jpg" : undefined;
}

export function BookingWizard({
  path, slug, professional, services, initial, step, days, week, previousWeek, nextWeek, requestKey,
  privateLink, email, signedIn, guardianAvailable, instantTerms, policyVersions, policyLines, policyDeadlines, fixedDeposit, depositPercent, balanceMethods,
}: Props) {
  const router = useRouter();
  const [selection, setSelection] = useState(initial);
  const [forMinor, setForMinor] = useState(false);
  const [navigating, startNavigation] = useTransition();
  const service = services.find(item => item.id === selection.service);
  const day = days.find(item => item.key === selection.date);
  const allowedTime = day?.slots.includes(selection.time) ? selection.time : "";
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone: professional.timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const timeLabel = (time: string) => time ? clock.format(new Date(time)) : "—";
  const selectedExtras = service?.extras.filter(option => selection.extras.includes(option.id)) ?? [];
  const extraPrice = selectedExtras.reduce((sum, item) => sum + item.cents, 0);
  const extraMinutes = selectedExtras.reduce((sum, item) => sum + item.minutes, 0);
  const total = (service?.cents ?? 0) + extraPrice;
  const minutes = (service?.minutes ?? 0) + extraMinutes;
  const deposit = calculatePolicyDeposit(total,fixedDeposit,depositPercent);
  const instant = !!service?.instant && !!instantTerms;
  const unavailableInstant = !!service?.instant && !instantTerms;
  const serviceThumb = service ? serviceImage(service.name) : undefined;
  const note = requestedAddOnNote(selectedExtras.map(option => option.name));

  function href(stage: number, value: Selection, firstDay = week) {
    const params = new URLSearchParams({ step: stageNames[stage] });
    if (value.service) params.set("service", value.service);
    if (value.date) params.set("date", value.date);
    if (value.time) params.set("time", value.time);
    if (stage === 2 && firstDay) params.set("week", firstDay);
    for (const extra of value.extras) params.append("extra", extra);
    return `${path}?${params}`;
  }

  function update(value: Selection) {
    setSelection(value);
    // Retain in-progress choices on browser back and page refresh.
    window.history.replaceState(null, "", href(step, value));
  }

  function go(stage: number, value = selection, firstDay = week) {
    startNavigation(() => router.push(href(stage, value, firstDay), { scroll: false }));
  }

  const optionGroups = service?.optionGroups ?? [];
  const canNext = !!service && (step !== 2 || !!allowedTime)
    && (step !== 1 || validOptionSelection(optionGroups, selection.extras));
  const next = () => { if (canNext) go(Math.min(3, step + 1)); };
  const back = () => go(Math.max(0, step - 1));
  const [state, requestAction, submitting] = useActionState(
    (instant ? startInstantBooking : makeBookingRequest).bind(null, slug, initial.service, requestKey, privateLink), { message: "" },
  );
  const guestAction = continueAfterSignIn.bind(null, href(3, selection));
  const groups = ["Morning", "Afternoon", "Evening"].map((label, index) => ({
    label,
    slots: (day?.slots ?? []).filter(slot => {
      const hour = Number(timeLabel(slot).slice(0, 2));
      return (hour < 12 ? 0 : hour < 17 ? 1 : 2) === index;
    }),
  })).filter(group => group.slots.length);

  function thumb(src: string | undefined, classes: string) {
    return <span className={cn("relative shrink-0 overflow-hidden rounded-sm bg-muted", classes)}>
      {src ? <Image src={src} alt="" fill sizes="64px" className="photo-grade object-cover" /> : null}
    </span>;
  }

  return (
    <div className="flex flex-col gap-8 md:gap-10">
      {/* Progress */}
      <ol className="flex gap-1.5 md:gap-3" aria-label="Booking progress">
        {STEPS.map((s, i) => (
          <li key={s} className="flex flex-1 flex-col gap-2.5" aria-current={i === step ? "step" : undefined}>
            <span className={cn("h-0.5 rounded-full", i <= step ? "bg-inverse" : "bg-line")} />
            <span className={cn("items-center gap-2 text-sm", i === step ? "flex font-medium" : "hidden md:flex", i > step && "text-ink-3")}>
              {i < step ? <Check size={14} strokeWidth={2} /> : <span className="text-[13px]">0{i + 1}</span>}
              {s}
            </span>
          </li>
        ))}
      </ol>

      <div className="grid gap-6 lg:grid-cols-[1fr_400px] lg:gap-12">
        <div className="flex min-w-0 flex-col gap-8">
          {step === 0 && (
            <fieldset className="flex flex-col gap-4">
              <legend className="pb-4 text-xl tracking-[-0.01em] md:text-2xl">Choose a service</legend>
              <div className="grid gap-3 md:grid-cols-2">
                {services.map(x => (
                  <label key={x.id} className={choice}>
                    <input type="radio" name="service" value={x.id} checked={selection.service === x.id}
                      onChange={() => update({ service: x.id, date: "", time: "", extras: [] })} className="sr-only" />
                    {thumb(serviceImage(x.name), "size-14")}
                    <span className="flex min-w-0 flex-1 flex-col"><span className="text-[15px] font-medium">{x.name}</span><span className="text-[13px] text-ink-2">{duration(x.minutes)}</span></span>
                    <span className="text-sm text-ink-2">{price(x.cents)}</span>
                  </label>
                ))}
              </div>
              {!services.length && <p className="text-sm text-ink-2">This professional has no bookable services.</p>}
            </fieldset>
          )}

          {step === 1 && (
            <fieldset className="flex flex-col gap-4">
              <legend className="pb-4 text-xl tracking-[-0.01em] md:text-2xl">Add-ons &amp; options</legend>
              {service?.extras.length ? <>
                <p className="text-sm text-ink-2">Choose options to update the price and duration. Some groups allow only one selection.</p>
                <div className="grid gap-3 md:grid-cols-2">
                  {service.extras.map(option => (
                    <label key={option.id} className={choice}>
                      <input type="checkbox" value={option.id} checked={selection.extras.includes(option.id)}
                        className="sr-only" onChange={event => update({ ...selection, date: "", time: "",
                          extras: toggleServiceOption(optionGroups, selection.extras, option.id, event.target.checked),
                        })} />
                      <span className="grid h-16 w-14 shrink-0 place-items-center rounded-sm bg-muted" aria-hidden="true">
                        {selection.extras.includes(option.id) ? <Check size={22} /> : <Plus size={22} strokeWidth={1.4} />}
                      </span>
                      <span className="flex flex-col"><span className="text-[15px] font-medium">{option.name}{option.cents > 0 ? ` · +${price(option.cents)}` : ""}{option.minutes > 0 ? ` · +${duration(option.minutes)}` : ""}</span>
                        <span className="text-[13px] text-ink-2">{optionGroups.filter(group => group.ids.includes(option.id)).map(group => group.name).join(" · ") || "Additional option"}</span></span>
                    </label>
                  ))}
                </div>
              </> : <p className="text-sm text-ink-2">This service has no optional add-ons. Continue to choose a date and time.</p>}
            </fieldset>
          )}

          {step === 2 && (
            <>
              <fieldset className="flex flex-col gap-4">
                <legend className="pb-4 text-xl tracking-[-0.01em] md:text-2xl">Pick a date</legend>
                <div className="grid grid-cols-4 gap-2 md:grid-cols-7">
                  {days.map(d => {
                    const closed = !d.slots.length;
                    return <label key={d.key} className={cn("flex flex-col items-center gap-1 rounded-md py-3",
                      closed ? "cursor-not-allowed bg-subtle text-ink-3" : "cursor-pointer border border-line has-[:checked]:border-transparent has-[:checked]:bg-inverse has-[:checked]:text-on-inverse has-[:focus-visible]:outline-2")}>
                      <input type="radio" name="day" value={d.key} disabled={closed} checked={selection.date === d.key}
                        onChange={() => update({ ...selection, date: d.key, time: "" })} className="sr-only" />
                      <span className="text-xs opacity-70">{d.day}</span>
                      <span className="text-xl tracking-[-0.01em]">{d.date}</span>
                    </label>;
                  })}
                </div>
                <div className="flex justify-between gap-2 text-sm">
                  {previousWeek ? <button type="button" onClick={() => go(2, { ...selection, date: "", time: "" }, previousWeek)}>← Previous week</button> : <span />}
                  {nextWeek && <button type="button" onClick={() => go(2, { ...selection, date: "", time: "" }, nextWeek)}>Next week →</button>}
                </div>
              </fieldset>
              <fieldset className="flex flex-col gap-4">
                <legend className="pb-4 text-xl tracking-[-0.01em] md:text-2xl">Pick a time</legend>
                {groups.map(({ label, slots }) => (
                  <div key={label} className="flex flex-col gap-2.5">
                    <p className="type-overline-sm text-ink-3">{label}</p>
                    <div className="grid grid-cols-3 gap-2 md:grid-cols-4 lg:flex lg:flex-wrap">
                      {slots.map(time => (
                        <label key={time} className="cursor-pointer rounded-full border border-line py-2.5 text-center text-sm font-medium has-[:checked]:border-transparent has-[:checked]:bg-inverse has-[:checked]:text-on-inverse has-[:focus-visible]:outline-2 lg:w-[120px]">
                          <input type="radio" name="time" value={time} checked={selection.time === time}
                            onChange={() => update({ ...selection, time })} className="sr-only" />
                          {timeLabel(time)}
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
                {!groups.length && <p role="status" className="text-sm text-ink-2">No times are available. Choose another date or week.</p>}
                <p className="text-[13px] text-ink-2">Times shown in {professional.timezone.replaceAll("_", " ")}.</p>
              </fieldset>
            </>
          )}

          {step === 3 && (
            <form id="details" action={signedIn ? requestAction : guestAction} className="flex flex-col gap-4">
              <h2 className="pb-2 text-xl tracking-[-0.01em] md:text-2xl">Your details</h2>
              {(!!policyLines?.length || !!policyDeadlines?.length) && <section className="rounded-md border border-line p-4">
                <h3 className="font-medium">Before your appointment</h3>
                {!!policyLines?.length && <ul className="list-disc pl-5 text-sm">{policyLines.map(line=><li key={line}>{line}</li>)}</ul>}
                {!!policyDeadlines?.length && <dl className="mt-3 text-sm">{policyDeadlines.map(deadline=><div key={deadline.label}>
                  <dt className="font-medium">{deadline.label}</dt><dd>{deadline.time}</dd>
                </div>)}</dl>}
              </section>}
              {balanceMethods && <section className="rounded-md border border-line p-4 text-sm">
                <h3 className="font-medium">Appointment payment</h3>
                <p>{instant ? `Pay ${price(deposit + 299)} online, including the ${price(299)} Favored booking fee. Your remaining ${price(total - deposit)} is payable by ${balanceMethodText(balanceMethods)}.`
                  : `Accepted remaining balance methods · ${balanceMethodText(balanceMethods)}. When an online deposit is required, it is collected with the Favored booking fee.`}</p>
              </section>}
              {signedIn ? <>
                <input name="starts" type="hidden" value={allowedTime} />
                {selectedExtras.map(option => <input key={option.id} type="hidden" name={rowId.safeParse(option.id).success ? "addon" : "extra"} value={option.id} />)}
                <label className="flex flex-col gap-2 text-sm font-medium">Email<input readOnly type="email" value={email ?? ""} className={field} /></label>
                {guardianAvailable && <fieldset className="flex flex-col gap-3">
                  <legend className="mb-2 text-sm font-medium">Who is the appointment for?</legend>
                  <label className={choice}><input type="radio" name="booking-for" value="self" className="size-4! shrink-0 accent-ink" checked={!forMinor} onChange={() => setForMinor(false)} /> Myself</label>
                  <label className={choice}><input type="radio" name="booking-for" value="minor" className="size-4! shrink-0 accent-ink" checked={forMinor} onChange={() => setForMinor(true)} /> A minor under my authorized care</label>
                  {forMinor && <>
                    <label className="flex flex-col gap-2 text-sm font-medium">First name or appointment name
                      <input name="appointment-name" maxLength={60} className={field} required />
                    </label>
                    <label className="flex flex-col gap-2 text-sm font-medium">Age range
                      <select name="age-band" className={field} defaultValue="" required>
                        <option value="" disabled>Select an age range</option>
                        <option value="under-6">Under 6</option>
                        <option value="6-12">6–12</option>
                        <option value="13-17">13–17</option>
                      </select>
                    </label>
                    <label className="flex items-start gap-3 text-sm"><input type="checkbox" name="guardian-attested" required className="mt-0.5 size-4! shrink-0" />
                      <span>I am an adult and have legal authority to arrange this appointment for the minor.</span>
                    </label>
                    <p className="text-sm text-ink-2">The professional reviews age, attendance and preparation requirements before offering a quote. You manage payment and appointment communications.</p>
                  </>}
                </fieldset>}
                <label className="flex flex-col gap-2 text-sm font-medium">Notes for your professional (optional)
                  <textarea name="intake" rows={3} maxLength={note ? 1198 - note.length : 1200} placeholder="Desired style, length, or materials you’re bringing…" className={field} />
                </label>
                {instant && <>
                  {balanceMethods?.map(method => <input key={method} type="hidden" name="balance-method" value={method} />)}
                  <input name="expected-total" type="hidden" value={total} />
                  <input name="expected-minutes" type="hidden" value={minutes} />
                  <input name="policy-versions" type="hidden" value={policyVersions ?? "/"} />
                  <input name="instant-terms" type="hidden" value={instantTerms} />
                  <p className="text-sm">Deposit {price(deposit)} · Booking fee $2.99 · Due now {price(deposit + 299)} · Remaining {price(total - deposit)}</p>
                  <p className="text-sm">{instantTerms}</p>
                  <LegalConsent scope="instant" />
                  <label className="flex items-start gap-3 text-sm"><input type="checkbox" name="instant-consent" required className="mt-0.5 size-4! shrink-0" /><span>I accept the terms and agree to pay the amount shown in Stripe sandbox.</span></label>
                </>}
                {state.message && <p role="status" className="text-[13px] text-ink-2">{state.message}</p>}
              </> : <p className="text-[15px] leading-6 text-ink-2">{instant ? "Sign in to continue to payment." : "Sign in to send this request."} We’ll keep your service, add-ons, date and time.</p>}
            </form>
          )}

          <div className="hidden items-center justify-between border-t border-line pt-6 md:flex">
            {step > 0 ? <Button type="secondary" onClick={back}>Back</Button> : <span />}
            {step < 3 ? (
              <button type="button" onClick={next} disabled={!canNext || navigating} className="inline-flex items-center gap-2.5 rounded-full bg-inverse py-1.5 pl-5 pr-1.5 text-sm font-medium text-on-inverse disabled:opacity-40">
                Continue to {STEPS[step + 1].toLowerCase()}
                <span className="grid size-8 place-items-center rounded-full bg-canvas text-ink"><ArrowRight size={14} /></span>
              </button>
            ) : (
              <Button type="primary-icon" disabled={submitting || !allowedTime || unavailableInstant}
                onClick={() => (document.getElementById("details") as HTMLFormElement)?.requestSubmit()}>
                {unavailableInstant ? "Instant checkout unavailable" : submitting ? "Opening…" : instant
                  ? signedIn ? "Continue to payment" : "Sign in to book" : signedIn ? "Request appointment" : "Sign in to request"}
              </Button>
            )}
          </div>
        </div>

        {/* Summary */}
        <aside className="flex flex-col gap-5 self-start rounded-md bg-subtle p-5 md:p-7 lg:sticky lg:top-40" aria-label="Your appointment">
          <p className="type-overline-sm text-ink-3">Your appointment</p>
          <div className="flex items-center gap-3.5">
            {thumb(serviceThumb, "size-16")}
            <span className="flex min-w-0 flex-col"><span className="text-[17px] tracking-[-0.005em]">{service?.name ?? "Choose a service"}</span><span className="text-sm text-ink-2">{professional.name}</span></span>
          </div>
          <dl className="text-sm">
            {[["Date", step >= 2 ? day?.label ?? "—" : "—"],
              ["Time", step >= 2 ? timeLabel(allowedTime) : "—"],
              ["Duration", service ? duration(service.minutes + extraMinutes) : "—"],
              ["Add-ons", selectedExtras.length ? selectedExtras.map(option => option.name).join(", ") : "—"]].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3 border-t border-line py-3"><dt className="text-ink-2">{k}</dt><dd className="text-right font-medium">{v}</dd></div>
            ))}
          </dl>
          <div className="flex items-baseline justify-between border-t border-line-strong pt-4">
            <span className="text-[15px] font-medium">Estimated service total</span>
            <span className="text-[32px] font-light tracking-[-0.03em]">{price(service ? service.cents + extraPrice : undefined)}</span>
          </div>
          <p className="text-[13px] leading-5 text-ink-2">{instant ? "Pay the deposit to confirm this appointment. Stripe sandbox only." : unavailableInstant ? "This service is configured for instant booking. Checkout is currently unavailable." : "Your professional will send a quote. No payment is collected when you request an appointment."}</p>
          {/* Mobile actions */}
          <div className="flex flex-col gap-2.5 md:hidden">
            {step < 3 ? <Button onClick={next} fullWidth disabled={!canNext || navigating}>Continue</Button>
              : <Button fullWidth disabled={submitting || !allowedTime || unavailableInstant}
                onClick={() => (document.getElementById("details") as HTMLFormElement)?.requestSubmit()}>
                {unavailableInstant ? "Instant checkout unavailable" : submitting ? "Opening…" : instant
                  ? signedIn ? "Continue to payment" : "Sign in to book" : signedIn ? "Request appointment" : "Sign in to request"}
              </Button>}
            {step > 0 && <button type="button" onClick={back} className="flex items-center justify-center gap-2 py-2 text-sm font-medium"><ArrowLeft size={14} />Back</button>}
          </div>
        </aside>
      </div>
    </div>
  );
}
