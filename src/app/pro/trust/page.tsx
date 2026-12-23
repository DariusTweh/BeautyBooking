import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getOwnBusiness } from "@/lib/session";
import { checkKinds, checkLabels, readTrust, trustLabel } from "@/lib/trust";
import { assertSandboxPlatform, sandboxConfig, stripeClient } from "@/lib/stripe-sandbox/config";
import { one, sandboxDb } from "@/lib/stripe-sandbox/store";
import { TrustForm } from "@/components/trust-form";
import { TrustNotifications } from "@/components/trust-panels";

async function readinessLabel(business: string, local: string) {
  if (process.env.STRIPE_SANDBOX_ENABLED !== "true") return "Sandbox payments are disabled.";
  if (local !== "sandbox_ready") return trustLabel(local);
  try {
    const config = sandboxConfig();
    if (!config) return "Sandbox payments are disabled.";
    const seller = await sandboxDb(config, db => one<{ account_id: string }>(db,
      "select account_id from stripe_sandbox.sellers where business_id=$1 and active and paused_reason is null", [business]));
    if (!seller) return "Sandbox payments are restricted.";
    const stripe = stripeClient(config);
    await assertSandboxPlatform(stripe, config);
    const [account,balance,settings] = await Promise.all([
      stripe.accounts.retrieve(seller.account_id), stripe.balance.retrieve({}, {stripeAccount:seller.account_id}),
      stripe.balanceSettings.retrieve({}, {stripeAccount:seller.account_id}),
    ]);
    if (balance.livemode !== false || account.id !== seller.account_id || !account.payouts_enabled ||
      account.capabilities?.transfers !== "active" || settings.payments?.payouts?.schedule?.interval !== "manual")
      return "Stripe reports that transfers, payouts, or manual scheduling are restricted.";
    return "Ready for Stripe sandbox payments and standard payouts.";
  } catch {
    return "Stripe sandbox readiness could not be checked. Try again shortly.";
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
      <p>{readiness}</p>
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
