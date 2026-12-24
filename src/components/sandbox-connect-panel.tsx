import { openSandboxDashboard, refreshSandboxConnect, startSandboxConnect } from "@/app/stripe-sandbox-actions";

export function SandboxConnectPanel({ accountId, status, notice, ready = false }: { accountId?: string; status: string; notice?: string; ready?: boolean }) {
  return <section className="panel stack" aria-labelledby="sandbox-connect-title">
    <h2 id="sandbox-connect-title">Stripe Connect sandbox</h2>
    <p>{status}</p>
    {notice === "unavailable" && <p className="feedback error" role="status">Stripe could not create or refresh the sandbox onboarding link. Try again shortly.</p>}
    {notice === "return" && <p className="feedback success" role="status">Onboarding returned successfully. Refresh readiness to verify transfers and payouts.</p>}
    {notice === "ready" && <p className="feedback success" role="status">Payment readiness confirmed. Sandbox checkout is now available for eligible bookings.</p>}
    {notice === "restricted" && <p className="feedback error" role="status">The account is still restricted. Complete the outstanding sandbox requirements, then refresh readiness.</p>}
    {notice === "dashboard-unavailable" && <p className="feedback error" role="status">The Express Dashboard link could not be created. Refresh readiness and try again.</p>}
    {!accountId && <form action={startSandboxConnect}><button className="button secondary">Create Stripe sandbox account and start onboarding</button></form>}
    {accountId && !ready && <form action={startSandboxConnect}><button className="button secondary">Continue Stripe sandbox onboarding</button></form>}
    {accountId && <form action={refreshSandboxConnect}><button className="button secondary">Refresh payment readiness</button></form>}
    {accountId && ready && <form action={openSandboxDashboard}><button className="button secondary">Open Express Dashboard</button></form>}
    {accountId && <p className="muted small">Connected sandbox account securely associated with this professional. Account ID: <code>{accountId}</code></p>}
    <p className="muted small">This does not accept real money. Payments, transfers and payouts remain in Stripe sandbox mode.</p>
  </section>;
}
