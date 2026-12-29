import { notFound } from "next/navigation";
import { AveeyaAction, EmptyState, PageHeading, SectionHeading } from "@/components/favored/ui";
import { getIdentity } from "@/lib/session";
import { readTrust } from "@/lib/trust";
import { policyObject } from "@/lib/stylist-policy";
import { OperationalDetails, OperationalLookup } from "./lookup";
import "@/components/favored/workspace.css";

export const metadata = { title: "Operations · Favored HQ", robots: { index: false } };

export default async function OperationsPage() {
  const { userId, client } = await getIdentity();
  if (!userId) notFound();
  const roles = await readTrust("staff");
  if (!roles.length) notFound();
  const finance = roles.includes("finance");
  const canSearch = finance || roles.includes("support");
  const { data } = await client.rpc("favored_hq_operations", { scope: "health", platform_account: process.env.STRIPE_SANDBOX_PLATFORM_ACCOUNT });
  const report = policyObject(data);
  return <div className="fv-group-workflow"><div className="fv-workflow fv-stack">
    <PageHeading title="Operations" actions={<AveeyaAction href="/admin" variant="secondary">Back to Favored HQ</AveeyaAction>} />
    <section className="fv-card">
      <SectionHeading title="Stylist activation" />
      <p className="fv-muted">Current counts at each milestone. A studio can reach milestones in a different order.</p>
      {report.activation ? <OperationalDetails record={report.activation} /> : <EmptyState>Activation figures are unavailable.</EmptyState>}
    </section>
    {canSearch && <section className="fv-card">
      <SectionHeading title="Worker queues and alerts" />
      <OperationalDetails record={report.queues} />
      {Array.isArray(report.alerts) && report.alerts.length > 0 ? report.alerts.map((alert, index) => <OperationalDetails key={index} record={alert} />)
        : <EmptyState>{report.queues ? "No open alerts." : "Worker figures are unavailable."}</EmptyState>}
      {Array.isArray(report.failed_jobs) && report.failed_jobs.length > 0 && <details>
        <summary>Jobs requiring attention</summary>
        <ul className="fv-records">{report.failed_jobs.map((job, index) => <li key={index}>
          <OperationalDetails record={job} />
        </li>)}</ul>
      </details>}
    </section>}
    {finance && <section className="fv-card">
      <SectionHeading title="Sandbox treasury and reward liabilities" />
      <p className="fv-muted">Fixture amounts track local reward simulations. Settled fee totals are cumulative ledger amounts.</p>
      {report.treasury ? <OperationalDetails record={report.treasury} currency /> : <EmptyState>Treasury figures are unavailable.</EmptyState>}
    </section>}
    {canSearch && <><OperationalLookup scope="individual" title="Individual appointments" /><OperationalLookup scope="group" title="Group appointments" /></>}
    {finance && <OperationalLookup scope="dispute" title="Stripe disputes" />}
  </div></div>;
}
