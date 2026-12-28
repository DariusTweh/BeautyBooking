import { openSandboxDashboard, refreshSandboxConnect, startSandboxConnect } from "@/app/stripe-sandbox-actions";
import { ContinueStripeSetup } from "@/components/favored/continue-stripe-setup";

export function SandboxConnectPanel({ accountId, status, notice, ready = false, canContinue, canCreate }: {
  accountId?: string; status: string; notice?: string; ready?: boolean; canContinue?: boolean; canCreate?: boolean;
}) {
  return <section className="fv-card fv-stack" aria-labelledby="sandbox-connect-title">
    <h2 id="sandbox-connect-title">Stripe Connect sandbox</h2>
    <p>{status}</p>
    {notice === "ready" && <p className="fv-feedback fv-success" role="status">Payment readiness confirmed. Sandbox checkout is now available for eligible bookings.</p>}
    {notice === "restricted" && <p className="fv-feedback fv-error" role="status">The account is still restricted. Complete the outstanding sandbox requirements, then refresh readiness.</p>}
    {notice === "dashboard-unavailable" && <p className="fv-feedback fv-error" role="status">The Express Dashboard link could not be created. Refresh readiness and try again.</p>}
    {!accountId && canCreate && <form action={startSandboxConnect}><button className="fv-action fv-action--secondary">Create Stripe sandbox account and start onboarding</button></form>}
    {accountId && canContinue && <ContinueStripeSetup kind="seller" />}
    {accountId && <form action={refreshSandboxConnect}><button className="fv-action fv-action--secondary">Refresh payment readiness</button></form>}
    {accountId && ready && <form action={openSandboxDashboard}><button className="fv-action fv-action--secondary">Open Express Dashboard</button></form>}
    {accountId && <p className="fv-muted fv-small">Connected sandbox account securely associated with this professional. Account ID: <code>{accountId}</code></p>}
    <p className="fv-muted fv-small">This does not accept real money. Payments, transfers and payouts remain in Stripe sandbox mode.</p>
  </section>;
}
