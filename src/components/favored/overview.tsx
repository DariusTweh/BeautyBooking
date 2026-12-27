import Image from "next/image";
import Link from "next/link";
import { ArrowRight, CalendarDays, ClipboardList, Clock3, ShieldCheck } from "lucide-react";
import { AveeyaAction, SectionHeading } from "./ui";
import { ShareBooking } from "./share-booking";

export type OverviewItem = {
  href: string;
  service: string;
  time: string;
  date?: string;
  status?: string;
  tone?: "confirmed" | "attention";
  details?: string;
};

export type OverviewList = { items: OverviewItem[]; unavailable?: boolean };

export type OverviewBusiness = {
  name: string;
  greetingName: string;
  location: string;
  date: string;
  publicPath?: string;
  needsSetup: boolean;
  privateBooking: boolean;
  canSchedule: boolean;
};

const requestsPath = "/pro/calendar?view=requests#booking-requests";

function AgendaList({ data, empty, icon: Icon }: { data: OverviewList; empty: string; icon: typeof CalendarDays }) {
  if (data.unavailable && !data.items.length) return <p className="fv-empty" role="status"><Icon size={20} aria-hidden />This information is temporarily unavailable.</p>;
  if (!data.items.length) return <p className="fv-empty"><Icon size={20} aria-hidden />{empty}</p>;
  return <>
    <ul className="fv-agenda">
      {data.items.map(item => <li key={item.href}>
        <Link href={item.href} className={item.date ? "fv-agenda-row fv-agenda-row--dated" : "fv-agenda-row"}>
          <span className="fv-agenda-time">{item.date && <span>{item.date}</span>}{item.time}</span>
          <span className="fv-agenda-service">{item.service}{item.details && <small>{item.details}</small>}</span>
          {item.status ? <span className="fv-status" data-tone={item.tone}>{item.status}</span> : <ArrowRight size={16} aria-hidden />}
        </Link>
      </li>)}
    </ul>
    {data.unavailable && <p className="fv-muted" role="status">Part of your schedule is temporarily unavailable.</p>}
  </>;
}

export function WorkspaceOverview({ business, today, upcoming, requests, preparation, finance, fixture }: {
  business: OverviewBusiness | null;
  today?: OverviewList;
  upcoming?: OverviewList;
  requests?: OverviewList;
  preparation?: OverviewList;
  finance?: React.ReactNode;
  fixture?: string;
}) {
  const gallery = <div className="fv-hero-photo"><Image src="/editorial/favored/14-banner-professional.jpg"
    fill sizes="(max-width: 767px) 350px, (max-width: 1023px) 310px, 420px" alt="" preload /></div>;
  return <div className="favored-overview">
    {fixture && <p className="fv-fixture">{fixture} · Synthetic data</p>}
    <header className="fv-hero">
      <div className="fv-hero-content">
        <p className="fv-kicker">{business?.date ?? "Professional workspace"}</p>
        <h1>{business ? `Welcome, ${business.greetingName}` : "Create your booking profile"}</h1>
        {business ? <p className="fv-studio"><strong>{business.name}</strong>{business.location && <span>{business.location}</span>}</p> :
          <p>Set up your business and service menu to start taking bookings.</p>}
        <div className="fv-hero-actions">
          {business?.needsSetup || !business ? <AveeyaAction variant="primary-icon" href="/pro/setup">
            {business ? "Continue setup" : "Start setup"}
          </AveeyaAction> : business.canSchedule ? <AveeyaAction variant="primary-icon" href="/pro/calendar/manual/new">
            Create appointment
          </AveeyaAction> : <AveeyaAction variant="primary-icon" href="/pro/settings">Business settings</AveeyaAction>}
          {business?.needsSetup && business.canSchedule && <AveeyaAction variant="secondary" href="/pro/calendar/manual/new">Create appointment</AveeyaAction>}
          {business?.publicPath && <ShareBooking path={business.publicPath} />}
          {business?.privateBooking && <AveeyaAction variant="secondary" href="/pro/invites">Invite a client</AveeyaAction>}
          {!business && <AveeyaAction variant="secondary" href="/pro/settings">Set up profile</AveeyaAction>}
        </div>
      </div>
      {gallery}
    </header>
    {business && today && upcoming && requests && <>
      {business.needsSetup && <section className="fv-notice">
        <ShieldCheck size={21} aria-hidden /><div><h2>Your booking page is a draft</h2><p>Finish your business setup to publish your page.</p></div>
        <AveeyaAction variant="link" href="/pro/setup">Review setup</AveeyaAction>
      </section>}
      <div className="fv-overview-grid">
        <section className="fv-card fv-schedule">
          <SectionHeading title="Today’s schedule" href="/pro/calendar" link="Open calendar" />
          <AgendaList data={today} empty="No appointments scheduled for today." icon={CalendarDays} />
        </section>
        {finance}
        <section className="fv-card fv-requests">
          <SectionHeading title="Booking requests" href={requestsPath} link="View requests" />
          <AgendaList data={requests} empty="No booking requests need attention." icon={ClipboardList} />
        </section>
        <section className="fv-card fv-upcoming">
          <SectionHeading title="Upcoming appointments" href="/pro/calendar" link="View calendar" />
          <AgendaList data={upcoming} empty="No upcoming appointments." icon={Clock3} />
        </section>
      </div>
      {!!preparation?.items.length && <section className="fv-card">
        <SectionHeading title="Today’s preparation" />
        <AgendaList data={preparation} empty="" icon={ClipboardList} />
      </section>}
      <nav className="fv-shortcuts" aria-label="Workspace shortcuts">
        <AveeyaAction variant="link" href="/pro/calendar/availability">Manage availability</AveeyaAction>
        <AveeyaAction variant="link" href="/pro/trust">Trust and verification</AveeyaAction>
      </nav>
    </>}
  </div>;
}

type Metric = [label: string, value: string];

export function EarningsCard({ net, metrics, balances, setup, status }: {
  net?: string;
  metrics?: Metric[];
  balances?: { href: string; amount: string }[];
  setup?: boolean;
  status?: string;
}) {
  return <section className="fv-card fv-earnings" aria-label="Earnings summary">
    <SectionHeading title="Earnings summary" href="/pro/earnings" link="View earnings" />
    {net && <dl className="fv-net"><dt>Net recorded earnings</dt><dd>{net}</dd></dl>}
    {metrics && <dl className="fv-metrics">{metrics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
    {status && <p className="fv-payment-status" role="status">{status}</p>}
    {setup && <AveeyaAction variant="secondary" href="/pro/settings/payments">Payment settings</AveeyaAction>}
    {!!balances?.length && <ul className="fv-balances">{balances.map(balance => <li key={balance.href}>
      <Link href={balance.href}>View appointment balance <span>{balance.amount}</span></Link>
    </li>)}</ul>}
  </section>;
}
