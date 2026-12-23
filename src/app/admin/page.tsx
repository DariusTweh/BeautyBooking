import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { TrustForm } from "@/components/trust-form";
import { TrustText } from "@/components/trust-panels";
import { caseLabels, checkLabels, readTrust, trustLabel, trustTime } from "@/lib/trust";
import { getIdentity } from "@/lib/session";
import { FinanceReviewForm } from "@/components/finance-review-form";

export const metadata = { title: "Staff dashboard", robots: { index: false } };

export default async function StaffDashboard() {
  if (!(await getIdentity()).userId) notFound();
  const roles = await readTrust("staff");
  if (!roles.length) notFound();
  const queue = await readTrust("queue");
  const { client } = await getIdentity();
  const { data: financeData } = roles.includes("support") || roles.includes("finance")
    ? await client.rpc("finance_review_queue") : { data: null };
  const financeReviews = Array.isArray(financeData) ? financeData as unknown as {
    id: string; event_id: string; subject_kind: string; requested_cents: number; reason: string; status: string; created_at: string;
  }[] : [];
  return <div className="wrap narrow page-space stack">
    <h1>Trust and support dashboard</h1>
    <p>Signed in with {roles.join(", ")} permissions.</p>
    {(roles.includes("support") || roles.includes("finance")) && <section className="panel stack">
      <h2>Case queue</h2>
      {queue.cases.length ? queue.cases.map(item => <Link key={item.id} href={`/admin/cases/${item.id}`}>
        {caseLabels[item.kind]} · {item.business_name} · {trustLabel(item.status)}
      </Link>) : <p>No cases in your queue.</p>}
    </section>}
    {(roles.includes("support") || roles.includes("finance")) && <section className="panel stack">
      <h2>Group finance review queue</h2>
      {financeReviews.length ? financeReviews.map(review => <details className="panel stack" key={review.id}>
        <summary>{review.subject_kind.replaceAll("_", " ")} · ${((review.requested_cents ?? 0) / 100).toFixed(2)} · {trustLabel(review.status)}</summary>
        <p>{review.reason}</p><p className="small">Event {review.event_id} · {trustTime(review.created_at)}</p>
        {roles.includes("finance") && (review.status === "pending" || review.status === "approved") && <FinanceReviewForm id={review.id} status={review.status} />}
      </details>) : <p>No group finance reviews.</p>}
    </section>}
    {roles.includes("verification") && <section className="panel stack">
      <h2>Verification queue</h2>
      {!queue.checks.length && <p>No verification requests.</p>}
      {queue.checks.map(check => <details className="panel stack" key={`${check.business_id}-${check.kind}`}>
        <summary>{check.business_name} · {checkLabels[check.kind]} · {trustLabel(check.status)}</summary>
        <p>Evidence reference {check.reference}</p>
        {check.status === "pending" && <TrustForm command="verification_decide" target={check.business_id} operation={randomUUID()} submit="Record verification decision">
          <input type="hidden" name="kind" value={check.kind} />
          <label className="field">Decision <select name="outcome">
            <option value="verified">Verified</option>
            {check.kind === "license" && <><option value="registered">Registration verified</option><option value="exempt">Exemption confirmed</option></>}
            <option value="declined">Declined</option>
          </select></label>
          {check.kind !== "identity" && <>
            <label className="field">Public scope, including jurisdiction or coverage <input name="scope" maxLength={180}/></label>
            <label className="field">Expiry date <input type="date" name="expires" /></label>
          </>}
          <TrustText label="Internal verification reason" max={500} />
        </TrustForm>}
      </details>)}
    </section>}
    <section className="panel stack">
      <h2>Your audit history</h2>
      <ul className="unlisted stack">{queue.audit.map(entry => <li key={entry.id}>
        {trustTime(entry.at)} · {trustLabel(entry.action)} · {entry.subject}{entry.reason && ` · ${entry.reason}`}
      </li>)}</ul>
    </section>
  </div>;
}
