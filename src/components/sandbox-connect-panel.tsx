import { refreshSandboxConnect, startSandboxConnect } from "@/app/stripe-sandbox-actions";
import { Field } from "./forms";

export function SandboxConnectPanel({ accountId, status, notice }: { accountId?: string; status: string; notice?: string }) {
  return <section className="panel stack" aria-labelledby="sandbox-connect-title">
    <h2 id="sandbox-connect-title">Stripe Connect sandbox</h2>
    <p>{status}</p>
    {notice === "invalid" && <p className="feedback error" role="status">Enter a valid sandbox connected account ID.</p>}
    {notice === "unavailable" && <p className="feedback error" role="status">Stripe could not create or refresh the sandbox onboarding link. Try again shortly.</p>}
    {notice === "return" && <p className="feedback success" role="status">Onboarding returned successfully. Refresh readiness to verify transfers and payouts.</p>}
    {notice === "ready" && <p className="feedback success" role="status">Payment readiness confirmed. Sandbox checkout is now available for eligible bookings.</p>}
    {notice === "restricted" && <p className="feedback error" role="status">The account is still restricted. Complete the outstanding sandbox requirements, then refresh readiness.</p>}
    <form action={startSandboxConnect} className="stack">
      <Field label="Connected sandbox account ID" name="account-id" defaultValue={accountId} placeholder="acct_..." required
        hint="Use the Stripe test-mode connected account ID, never a live account ID." />
      <button className="button secondary">Open Stripe sandbox onboarding</button>
    </form>
    {accountId && <form action={refreshSandboxConnect}><button className="button secondary">Refresh payment readiness</button></form>}
    <p className="muted small">This does not accept real money. Payments, transfers and payouts remain in Stripe sandbox mode.</p>
  </section>;
}
