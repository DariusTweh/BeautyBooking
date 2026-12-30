import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { TrustForm } from "@/components/trust-form";
import { AveeyaAction, EmptyState, PageHeading, SectionHeading } from "@/components/favored/ui";
import { invoiceMetricLabels, invoiceTotals } from "@/lib/appointment-invoice";
import { money } from "@/lib/format";
import "@/components/favored/workspace.css";
import { caseLabels, checkLabels, readTrust, trustLabel, trustTime } from "@/lib/trust";
import { getIdentity } from "@/lib/session";
import { FinanceReviewForm } from "@/components/finance-review-form";

export const metadata = { title: "Favored HQ", robots: { index: false } };

const periods = [30, 90, 365] as const;
const profileMetrics = {
  registered_stylists: "Registered stylists",
  verified_stylists: "Verified stylists",
  published_profiles: "Published profiles",
  active_stylists: "Active stylists",
  registered_customers: "Registered customer accounts",
  active_customers: "Active customers",
};
const appointmentMetrics = {
  confirmed_appointments: "Confirmed appointments",
  completed_appointments: "Completed appointments",
  cancelled_appointments: "Cancelled appointments",
  group_bookings: "Group bookings",
  open_cases: "Open support cases",
  notification_failures: "Notification failures",
};
const financeMetrics = {
  service_volume: "Gross service payment volume",
  platform_fee_gross: "Gross platform fee revenue",
  platform_fee_refund_adjusted: "Refund-adjusted platform revenue",
  reward_obligations: "Reward obligations",
};

function Metrics({ labels, values, currency = false }: {
  labels: Record<string, string>; values: Record<string, number>; currency?: boolean;
}) {
  return <dl className="fv-metrics">{Object.entries(labels).map(([key, label]) => <div key={key}>
    <dt>{label}</dt><dd>{currency ? money(values[key]) : values[key].toLocaleString()}</dd>
  </div>)}</dl>;
}

export default async function StaffDashboard({ searchParams }: {
  searchParams: Promise<{ days?: string }>;
}) {
  if (!(await getIdentity()).userId) notFound();
  const roles = await readTrust("staff");
  if (!roles.length) notFound();
  const { client } = await getIdentity();
  const { days: selection } = await searchParams;
  const days = periods.find(period => String(period) === selection) ?? 30;
  const [queue, overview, { data: financeData }, invoiceResult] = await Promise.all([
    readTrust("queue"),
    client.rpc("favored_hq_overview", { days }),
    roles.includes("support") || roles.includes("finance") ? client.rpc("finance_review_queue") : { data: null },
    roles.includes("finance") ? client.rpc("favored_invoice_totals", { days }) : null,
  ]);
  const invoiceMetrics = invoiceTotals.safeParse(invoiceResult?.data).data;
  const metrics = !overview.error && overview.data ? overview.data as unknown as {
    activity: Record<string, number>; sandbox_finance: Record<string, number> | null;
  } : null;
  const financeReviews = Array.isArray(financeData) ? financeData as unknown as {
    id: string; event_id: string; subject_kind: string; requested_cents: number; reason: string; status: string; created_at: string;
  }[] : [];
  return <div className="fv-group-workflow"><div className="fv-workflow fv-stack">
    <PageHeading title="Favored HQ" actions={<>
      <AveeyaAction href="/admin/operations" variant="secondary">Operations</AveeyaAction>
      {roles.some(role => ["legal_owner", "verification", "support"].includes(role)) &&
        <AveeyaAction href="/admin/governance" variant="secondary">Operational review</AveeyaAction>}
      {(roles.includes("legal_owner") || roles.includes("support")) &&
        <AveeyaAction href="/admin/legal" variant="secondary">Legal administration</AveeyaAction>}
      {(roles.includes("support") || roles.includes("verification")) &&
        <AveeyaAction href="/admin/directory" variant="secondary">Directory</AveeyaAction>}
    </>} />
    <section className="fv-card fv-stack" aria-labelledby="hq-overview">
      <SectionHeading title="Overview" id="hq-overview" />
      <nav className="fv-actions" aria-label="Overview date range">
        {periods.map(period => <Link key={period} href={`/admin?days=${period}`} aria-current={period === days ? "page" : undefined}
          className={`fv-action fv-action--${period === days ? "primary" : "secondary"}`}>Last {period} days</Link>)}
      </nav>
      {metrics ? <div className="fv-overview-grid">
        <div className="fv-card"><h3>Stylists and customers</h3><Metrics labels={profileMetrics} values={metrics.activity} /></div>
        <div className="fv-card"><h3>Appointments and operations</h3><Metrics labels={appointmentMetrics} values={metrics.activity} /></div>
      </div> : <EmptyState>Overview metrics are temporarily unavailable.</EmptyState>}
      {metrics?.sandbox_finance && <div className="fv-card">
        <h3>Sandbox financial activity</h3>
        <Metrics labels={financeMetrics} values={metrics.sandbox_finance} currency />
      </div>}
      {invoiceMetrics && <div className="fv-card"><h3>Individual invoices for appointments confirmed in this period</h3>
        <Metrics labels={invoiceMetricLabels} values={invoiceMetrics} currency />
      </div>}
      <p className="fv-muted">Profile, registration, reward and open case figures are current totals. The selected period filters activity.</p>
    </section>
    {(roles.includes("support") || roles.includes("finance")) && <section className="fv-card fv-stack">
      <h2>Case queue</h2>
      {queue.cases.length ? queue.cases.map(item => <Link key={item.id} href={`/admin/cases/${item.id}`}>
        {caseLabels[item.kind]} · {item.business_name} · {trustLabel(item.status)}
      </Link>) : <EmptyState>No cases in your queue.</EmptyState>}
    </section>}
    {(roles.includes("support") || roles.includes("finance")) && <section className="fv-card fv-stack">
      <h2>Group finance review queue</h2>
      {financeReviews.length ? financeReviews.map(review => <details className="fv-card fv-stack" key={review.id}>
        <summary>{review.subject_kind.replaceAll("_", " ")} · ${((review.requested_cents ?? 0) / 100).toFixed(2)} · {trustLabel(review.status)}</summary>
        <p>{review.reason}</p><p className="fv-small">Event {review.event_id} · {trustTime(review.created_at)}</p>
        {roles.includes("finance") && (review.status === "pending" || review.status === "approved") && <FinanceReviewForm id={review.id} status={review.status} />}
      </details>) : <EmptyState>No group finance reviews.</EmptyState>}
    </section>}
    {roles.includes("verification") && <section className="fv-card fv-stack">
      <h2>Verification queue</h2>
      {!queue.checks.length && <EmptyState>No verification requests.</EmptyState>}
      {queue.checks.map(check => <details className="fv-card fv-stack" key={`${check.business_id}-${check.kind}`}>
        <summary>{check.business_name} · {checkLabels[check.kind]} · {trustLabel(check.status)}</summary>
        {check.kind !== "identity" && <p>Evidence reference {check.reference}</p>}
        {check.status === "pending" && <TrustForm favored command="verification_decide" target={check.business_id} operation={randomUUID()} submit="Record verification decision">
          <input type="hidden" name="kind" value={check.kind} />
          <label className="fv-field">Decision <select name="outcome">
            <option value="verified">Verified</option>
            {check.kind === "license" && <><option value="registered">Registration verified</option><option value="exempt">Exemption confirmed</option></>}
            <option value="declined">Declined</option>
          </select></label>
          {check.kind !== "identity" && <>
            <label className="fv-field">Public scope, including jurisdiction or coverage <input name="scope" maxLength={180}/></label>
            <label className="fv-field">Expiry date <input type="date" name="expires" /></label>
          </>}
          <label className="fv-field">Internal verification reason <textarea name="body" maxLength={500} required rows={3} /></label>
        </TrustForm>}
      </details>)}
    </section>}
    <section className="fv-card fv-stack">
      <h2>Your audit history</h2>
      <ul className="fv-unlisted fv-stack">{queue.audit.map(entry => <li key={entry.id}>
        {trustTime(entry.at)} · {trustLabel(entry.action)} · {entry.subject}{entry.reason && ` · ${entry.reason}`}
      </li>)}</ul>
    </section>
  </div></div>;
}
