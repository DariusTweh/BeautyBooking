import { updateWaitlist } from "@/app/waitlist-actions";
import { AccountDeletionForm, AdultAttestationForm, OperationalForm } from "@/components/operational-forms";
import "@/components/favored/workspace.css";
import { withdrawAccountDeletion } from "@/app/operational-actions";
import { policyObject } from "@/lib/stylist-policy";
import { updateVisitFollowups } from "@/app/favorite-actions";
import type { Metadata } from "next";
import Link from "next/link";
import { signOut } from "@/app/auth/actions";
import { bookingTime } from "@/lib/booking-format";
import { bookingStatus, statusLabels } from "@/lib/bookings";
import { WelcomeReward } from "@/components/welcome-reward";
import { money } from "@/lib/format";
import { bookingPaymentsForList } from "@/lib/stripe-sandbox/booking-payment";
import { requireIdentity } from "@/lib/session";
import { Button } from "@/components/aveeya/Button";
import { CustomerPage } from "@/components/aveeya/CustomerPage";
import { PageHero } from "@/components/aveeya/PageHero";
import { Container } from "@/components/aveeya/Section";
import { TrustNotifications } from "@/components/trust-panels";

export const metadata: Metadata = { title: "Customer account" };

export default async function Account({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const { email, userId, client } = await requireIdentity();
  const { notice } = await searchParams;
  const result = await client.from("booking_requests").select("*, bookings(starts_at, quote:booking_quotes!bookings_id_active_quote_id_fkey(id, starts_at, timezone, labor_cents, materials_cents)), pending:booking_quotes!booking_requests_pending_quote_fk(id, starts_at, expires_at, timezone, labor_cents, materials_cents)")
    .eq("customer_id", userId).order("created_at", { ascending: false });
  if (result.error) throw new Error("Couldn't load your appointments.");

  const [rewardResult,favoritesResult,rebookResult,followups,notifications,rewardHistory,privacy,reliabilityResult,waitlist]=await Promise.all([
    client.rpc("welcome_reward_summary"),client.rpc("customer_favorite_stylists"),client.rpc("customer_rebook_options"),client.rpc("get_visit_followups"),client.rpc("appointment_notification_history"),client.rpc("customer_reward_history"),
    client.rpc("favored_v1_privacy_request", { wanted: userId, command: "own-status" }),
    client.rpc("favored_reliability_status"),client.rpc("favored_customer_waitlist"),
  ]);
  const reliability = policyObject(reliabilityResult.data);
  const deletion = policyObject(privacy.data);
  const favorites=favoritesResult.data??[];
  const rebook=new Map((rebookResult.data??[]).map(item=>[item.booking,item]));
  function rebookHref(id:string) {
    const option=rebook.get(id);
    if (!option) return null;
    const query=new URLSearchParams({service:option.service,step:"options"});
    for (const addon of option.addons) query.append("extra",addon);
    return `/book/${option.slug}?${query}`;
  }
  const payments = await bookingPaymentsForList(result.data.map(request => ({
    ...request, quote: request.bookings?.quote ?? request.pending,
  })));

  const activeStatuses = new Set(["requested", "awaiting_confirmation", "confirmed", "in_progress"]);
  const visits = result.data.map(request => ({
    request,
    status: bookingStatus(request, request.pending),
    payment: payments?.get(request.id),
  }));
  const isOpen = ({ status, payment }: typeof visits[number]) => activeStatuses.has(status) || payment?.payBalance;
  const active = visits.filter(isOpen);
  const past = visits.filter(visit => !isOpen(visit));

  function appointmentList(items: typeof visits) {
    return <ul className="unlisted stack">
      {items.map(({ request, status, payment }) => {
        const { pending } = request;
        const rebooking=rebookHref(request.id);
        const alternate = request.bookings && pending && Date.parse(pending.expires_at) > Date.now();
        return <li key={request.id} className="flex flex-col gap-2 border-t border-line py-4 text-sm text-ink-2">
          <Link className="text-lg font-medium text-ink hover:underline" href={`/bookings/${request.id}`}>{request.service_name} · {request.business_name}</Link>
          <p>{bookingTime(request.bookings?.starts_at ?? pending?.starts_at ?? request.requested_start, request.bookings?.quote?.timezone ?? pending?.timezone ?? request.timezone)} · {statusLabels[status]}</p>
          {rebooking && <Link className="underline" href={rebooking}>Book this service again</Link>}
          {alternate && <p>Alternate time offered</p>}
          {((status === "awaiting_confirmation" && payment?.payDeposit) || payment?.recovery) && <div>
            <Button href={`/bookings/${request.id}#payment`} type="primary-icon">Pay deposit</Button>
          </div>}
          {payment?.service != null && <p>{payment.label} · {money(payment.captured - payment.refunded)} paid · {money(payment.remaining)} remaining service balance</p>}
          {!payments && <p>Payment status temporarily unavailable</p>}
        </li>;
      })}
    </ul>;
  }

  return (
    <CustomerPage>
      <PageHero crumbs={[{ label: "Home", href: "/" }, { label: "Account" }]} title="Your account" description={email ?? ""} />
      <Container className="flex flex-col gap-6 pb-[72px] md:pb-24 lg:pb-[120px]">
      <WelcomeReward data={rewardResult.data} unavailable={!!rewardResult.error} />
      {(reliability.since || Number(reliability.confirmed_no_shows) > 0) && <section className="rounded-md border border-line p-5 md:p-7" aria-labelledby="booking-access">
        <h2 className="text-xl" id="booking-access">Booking access</h2>
        {typeof reliability.eligible_after === "string" ? <>
          <p>Request-only booking. You can still send appointment requests for professional approval.</p>
          <p>{String(reliability.progress ?? 0)} of 3 consecutive successful appointments completed. The minimum restriction period ends {bookingTime(reliability.eligible_after,"UTC")} UTC.</p>
          {reliability.open_review === true && <p>A review is pending. Instant booking can reopen after the review and restoration requirements are complete.</p>}
        </> : <p>Instant booking is available where offered. A second confirmed no-show within 90 days will require professional approval.</p>}
      </section>}
      {!!rewardHistory.data?.length && <section className="rounded-md border border-line p-5 md:p-7">
        <h2 className="text-xl">Reward activity</h2>
        <ul className="unlisted">{rewardHistory.data.map(item => <li key={item.id} className="border-t border-line py-3 text-sm">
          <Link className="underline" href={`/bookings/${item.booking}`}>View appointment</Link>
          <p className="capitalize">{item.status} · {bookingTime(item.activity_at, "UTC")}</p>
        </li>)}</ul>
      </section>}
      <section className="rounded-md border border-line p-5 md:p-7 fv-stack" id="waitlist">
        <h2 className="text-xl">Your waitlists</h2>
        {waitlist.error ? <p>Waitlist preferences are temporarily unavailable.</p> :
          !Array.isArray(waitlist.data) || waitlist.data.length === 0 ? <p>You haven’t joined any waitlists.</p> :
          waitlist.data.map(policyObject).map(entry => {
            const service = String(entry.service);
            const query = new URLSearchParams({ service, step: "time" });
            if (typeof entry.from === "string") query.set("date", entry.from);
            if (Array.isArray(entry.extras)) for (const option of entry.extras) query.append("extra", String(option));
            return <div className="fv-record fv-stack" key={service}>
              <h3>{String(entry.service_name)} · {String(entry.professional)}</h3>
              <p>{entry.from ? `${entry.from} to ${entry.to}` : "Any date"} · {entry.notify ? "Email alerts on" : "Email alerts paused"}</p>
              <Link className="underline" href={`/book/${entry.slug}?${query}`}>Edit preferences</Link>
              <OperationalForm action={updateWaitlist.bind(null, service, entry.notify ? "pause" : "resume", [])}
                label={entry.notify ? "Pause emails" : "Enable emails"} />
              <OperationalForm action={updateWaitlist.bind(null, service, "leave", [])} label="Leave waitlist" />
            </div>;
          })}
      </section>
      <details className="rounded-md border border-line p-5 md:p-7">
        <summary>Age eligibility</summary>
        <p>During the pilot, adults can book services for themselves.</p>
        <AdultAttestationForm />
      </details>
      <details className="rounded-md border border-line p-5 md:p-7">
        <summary>Account deletion</summary>
        <p className="my-3">Records needed for appointments, refunds, disputes or legal obligations remain available during review.</p>
        {deletion.status === "open" || deletion.status === "review" ? <>
          <p>Your privacy request is {deletion.status === "open" ? "awaiting review" : "under review"}.</p>
          {typeof deletion.recovery_until === "string" && <p>Recovery window ends {bookingTime(deletion.recovery_until,"UTC")} UTC.</p>}
          <OperationalForm action={withdrawAccountDeletion} label="Withdraw request" />
        </> : <AccountDeletionForm />}
      </details>
      <section id="email-preferences" className="rounded-md border border-line p-5 md:p-7">
        <h2 className="text-xl">After-visit email preferences</h2>
        <form action={updateVisitFollowups} className="flex flex-col items-start gap-3">
          <label className="flex items-start gap-3"><input type="checkbox" name="visit-followups" defaultChecked={followups.data??false} className="mt-1 size-4! shrink-0" />
            Review invitations, rebooking reminders and reward updates
          </label>
          <Button type="secondary" submit>Save email preference</Button>
        </form>
      </section>
      <section className="rounded-md border border-line p-5 md:p-7">
        <h2 className="text-xl">Favorite stylists</h2>
        {favorites.length ? <ul>{favorites.map(item=><li key={item.slug}><Link className="underline" href={`/p/${item.slug}`}>{item.name}</Link></li>)}</ul>
          : <p>Save a stylist from their profile to find them again here.</p>}
      </section>
      <section className="panel stack">
        <h2 className="text-2xl">Your appointments</h2>
        {visits.length ? <>
          <div className="stack"><h3 className="text-lg">Open and upcoming</h3>{active.length ? appointmentList(active) : <p>No open appointments.</p>}</div>
          {!!past.length && <div className="stack"><h3 className="text-lg">Past appointments</h3>{appointmentList(past)}</div>}
        </> : <p>You have no appointments yet. Find your professional to request a time.</p>}
        <div><Button href="/find">Find a professional</Button></div>
      </section>
      <section className="rounded-md border border-line p-5 md:p-7" aria-labelledby="appointment-email-title">
        <h2 className="text-xl" id="appointment-email-title">Appointment email history</h2>
        {notifications.error ? <p>Email history is temporarily unavailable.</p> : notifications.data?.length ? <>
          <p className="text-sm text-ink-2">Delivered means the receiving mail server accepted the email.</p>
          <ul className="unlisted">{notifications.data.map(item => <li key={item.id} className="flex flex-col gap-1 border-t border-line py-3">
            <Link className="underline capitalize" href={item.booking_id ? `/bookings/${item.booking_id}` : `/groups/${item.group_id}`}>
              {item.purpose.replaceAll("_", " ")}
            </Link>
            <p className="text-sm text-ink-2"><span className="capitalize">{item.status.replaceAll("_", " ")}</span> · {bookingTime(item.activity_at, "UTC")}</p>
          </li>)}</ul>
        </> : <p>No appointment emails yet.</p>}
      </section>
      <TrustNotifications />
      <div className="flex flex-wrap gap-3">
        <Button href="/groups" type="secondary">Group bookings</Button>
        <Button href="/pro" type="secondary">Switch to professional mode</Button>
        <form action={signOut}><Button submit type="secondary">Sign out</Button></form>
      </div>
      {notice === "sign-out" && <p className="feedback error">Sign-out failed. Please try again.</p>}
      </Container>
    </CustomerPage>
  );
}
