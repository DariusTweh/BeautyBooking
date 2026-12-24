import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getOwnBusiness } from "@/lib/session";
import { checkKinds, checkLabels, readTrust, trustLabel } from "@/lib/trust";
import { sandboxConfig, stripeClient } from "@/lib/stripe-sandbox/config";
import { inspectConnectedAccount } from "@/lib/stripe-sandbox/connect";
import { one, sandboxDb } from "@/lib/stripe-sandbox/store";
import { TrustForm } from "@/components/trust-form";
import { TrustNotifications } from "@/components/trust-panels";
import { SandboxConnectPanel } from "@/components/sandbox-connect-panel";

async function readinessLabel(business: string, local: string) {
  if (process.env.STRIPE_SANDBOX_ENABLED !== "true") return { label: "Sandbox payments are disabled.", accountId: undefined, ready: false };
  if (local !== "sandbox_ready") return { label: trustLabel(local), accountId: undefined, ready: false };
  try {
    const config = sandboxConfig();
    if (!config) return { label: "Sandbox payments are disabled.", accountId: undefined, ready: false };
    const seller = await sandboxDb(config, db => one<{ account_id: string; active: boolean; paused_reason: string | null }>(db,
      "select account_id,active,paused_reason from stripe_sandbox.sellers where business_id=$1", [business]));
    if (!seller) return { label: "No Stripe sandbox connected account is linked yet.", accountId: undefined, ready: false };
    const readiness = await inspectConnectedAccount(stripeClient(config), config, seller.account_id);
    return { label: readiness.ready ? readiness.reason : (seller.paused_reason ?? readiness.reason), accountId: seller.account_id, ready: readiness.ready };
  } catch {
    return { label: "Stripe sandbox readiness could not be checked. Try again shortly.", accountId: undefined, ready: false };
  }
}

export default async function ProfessionalTrustPage() {
  const business = await getOwnBusiness();
  if (!business) notFound();
  const data = await readTrust("professional",business.id);
  const readiness = await readinessLabel(business.id,data.readiness);
  return <>
    <div><h1>Trust and payment readiness</h1>
      <p className="muted">Professional checks are reviewed separately from payment setup. Scheduling remains available for published profiles.</p></div>
    <section className="panel stack">
      <h2>Stripe sandbox readiness</h2>
      <p>{readiness.label}</p>
      <SandboxConnectPanel accountId={readiness.accountId} status={readiness.label} ready={readiness.ready} />
      {data.pauseReason && <p role="status">{data.pauseReason}</p>}
      {data.restrictedCases.map(item => <p key={item.id}><Link href={`/support/${item.id}`}>{trustLabel(item.kind)}</Link> · {trustLabel(item.status)}</p>)}
    </section>
    {checkKinds.map(kind => {
      const check = data.checks.find(item=>item.kind===kind);
      return <section className="panel stack" key={kind}>
        <h2>{checkLabels[kind]}</h2><p>{trustLabel(check?.status ?? "not requested")}</p>
        {check?.scope && <p>{check.scope}</p>}
        <details><summary>Request review</summary>
          <p className="muted">Enter an approved verification or support reference. Never include an ID number or upload identity, insurance, or bank documents here.</p>
          <TrustForm command="verification_request" target={business.id} operation={randomUUID()} submit="Request review">
            <input type="hidden" name="kind" value={kind} />
            <label className="field">Reference <input name="body" maxLength={180} required /></label>
          </TrustForm>
        </details>
      </section>;
    })}
    <TrustNotifications />
  </>;
}
