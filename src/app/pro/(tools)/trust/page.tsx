import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getOwnBusiness } from "@/lib/session";
import { checkKinds, checkLabels, readTrust, trustLabel } from "@/lib/trust";
import { TrustForm } from "@/components/trust-form";
import { TrustNotifications } from "@/components/trust-panels";

export default async function ProfessionalTrustPage() {
  const business = await getOwnBusiness();
  if (!business) notFound();
  const data = await readTrust("professional",business.id);
  return <>
    <div><h1>Trust and safety</h1>
      <p className="fv-muted">Professional checks are reviewed separately from payment setup. Scheduling remains available for published profiles.</p></div>
    <section className="fv-card fv-stack">
      <h2>Payment settings</h2>
      <Link href="/pro/settings/payments">Manage Stripe verification and payouts</Link>
    </section>
    {(data.restrictedCases.length > 0 || data.providerRestrictions.length > 0) && <section className="fv-card fv-stack">
      <h2>Booking restrictions</h2>
      {data.restrictedCases.map(item => <p key={item.id}><Link href={`/support/${item.id}`}>{trustLabel(item.kind)}</Link> · {trustLabel(item.status)}</p>)}
      {data.providerRestrictions.map(item => <p key={`${item.booking}-${item.reason}`}><Link href={`/pro/calendar/${item.booking}`}>{item.reason}</Link></p>)}
    </section>}
    {checkKinds.map(kind => {
      const check = data.checks.find(item=>item.kind===kind);
      return <section className="fv-card fv-stack" key={kind}>
        <h2>{checkLabels[kind]}</h2><p>{trustLabel(check?.status ?? "not requested")}</p>
        {check?.scope && <p>{check.scope}</p>}
        <details><summary>Request review</summary>
          <p className="fv-muted">Enter an approved verification or support reference. Never include an ID number or upload identity, insurance, or bank documents here.</p>
          <TrustForm command="verification_request" target={business.id} operation={randomUUID()} submit="Request review">
            <input type="hidden" name="kind" value={kind} />
            <label className="fv-field">Reference <input name="body" maxLength={180} required /></label>
          </TrustForm>
        </details>
      </section>;
    })}
    <TrustNotifications />
  </>;
}
