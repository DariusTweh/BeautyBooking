import { loadDirectEarnings, loadEarnings } from "@/lib/stripe-sandbox/earnings";
import Link from "next/link";
import { AveeyaAction } from "@/components/favored/ui";
import { Metric, WorkspaceHeading, WorkspacePanel } from "@/components/workspace/ui";
import { approveInstantQuote, requestInstantQuote } from "@/app/stripe-sandbox-actions";
import { bookingTime } from "@/lib/booking-format";
import { money } from "@/lib/format";
import { invoiceMetricLabels, invoiceTotals } from "@/lib/appointment-invoice";
import { getOwnBusiness, requireIdentity } from "@/lib/session";
import { sandboxConfig, sandboxPublishableKey } from "@/lib/stripe-sandbox/config";
import { caseLabels, readTrust, trustLabel } from "@/lib/trust";
import { SandboxSellerDashboard } from "@/components/sandbox-seller-dashboard";
import { SandboxConnectPanel } from "@/components/sandbox-connect-panel";

export default async function Earnings({ searchParams }: { searchParams: Promise<{ cashout?: string; notice?: string; connect?: string }> }) {
  const business = await getOwnBusiness();
  const query = await searchParams;
  if (!business) return <><WorkspaceHeading title="Earnings" /><WorkspacePanel title="Set up your workspace">
    <p>Create a business before connecting payments.</p><Link href="/pro/setup" className="fv-action">Start stylist setup</Link>
  </WorkspacePanel></>;
  const { client } = await requireIdentity();
  const invoiceMetricsResult = await client.rpc("favored_invoice_totals", { studio: business.id });
  const invoiceMetrics = invoiceTotals.safeParse(invoiceMetricsResult.data).data;
  let config: ReturnType<typeof sandboxConfig>;
  try {
    config = sandboxConfig();
  } catch (error) {
    console.error("[sandbox-earnings-config]", error instanceof Error ? error.message : "Unknown configuration error");
    return <>
      <Link className="back-link" href="/pro/calendar">← Back to calendar</Link>
      <h1>Sandbox earnings</h1>
      <section className="fv-card fv-stack">
        <h2>Sandbox setup needs attention</h2>
        <p role="status">Stripe sandbox settings are invalid for this deployment. Earnings and onboarding will be available once the staging configuration is corrected.</p>
      </section>
    </>;
  }
  if (!config) return <><h1>Sandbox earnings</h1><section className="fv-card fv-stack"><p>Stripe sandbox payments are disabled for this staging environment.</p></section></>;
  let data: Awaited<ReturnType<typeof loadEarnings>>;
  let direct: Awaited<ReturnType<typeof loadDirectEarnings>>;
  try {
    [data, direct] = await Promise.all([loadEarnings(config, business.id, query), loadDirectEarnings(config, business.id)]);
  } catch (error) {
    console.error("[sandbox-earnings-load]", error instanceof Error ? error.message.slice(0, 180) : "unknown error");
    return <><h1>Sandbox earnings</h1><section className="fv-card fv-stack"><h2>Payment data unavailable</h2>
      <p role="status">We could not load sandbox payment data. Refresh this page; if it continues, confirm the hosted database migration and worker connection.</p>
      <SandboxConnectPanel status="Payment readiness could not be checked." notice={query.connect} />
    </section></>;
  }
  const publishableKey = sandboxPublishableKey();
  const connectionStatus = !data.seller ? "Not connected" : data.seller.paused_reason ? "Action required" : data.seller.active ? "Ready" : "Onboarding incomplete";
  const connectionReason = data.seller?.paused_reason ?? (data.seller?.active
    ? "Ready for Stripe sandbox payments and standard payouts."
    : "Create a Stripe sandbox account to enable payment-required bookings.");
  const trust = data.seller ? await readTrust("professional", business.id) : { restrictedCases: [], providerRestrictions: [] };
  return <>
    <WorkspaceHeading title="Earnings" description="Stripe sandbox · USD"><AveeyaAction href="/pro/settings/payments" variant="secondary">Payment settings</AveeyaAction></WorkspaceHeading>
    {invoiceMetrics && <WorkspacePanel title="Individual appointment invoices">
      <dl className="fv-metrics">{Object.entries(invoiceMetricLabels).map(([key, label]) => <div key={key}>
        <dt>{label}</dt><dd>{money(invoiceMetrics[key as keyof typeof invoiceMetrics])}</dd>
      </div>)}</dl>
    </WorkspacePanel>}
    {direct?.accounts.length ? <WorkspacePanel title="Stripe-managed merchant earnings">
      {direct.totals && <p>Captured service {money(direct.totals.service)} · {direct.totals.settled === direct.totals.counted
        ? `Processing ${money(direct.totals.processing)} · Merchant net ${money(direct.totals.net)}`
        : "Stripe reconciliation pending"}</p>}
      {direct.accounts.map(account => <div key={account.accountId}>
        <p>Available {account.available === null ? "Unavailable" : money(account.available)} · Pending {account.pending === null ? "Unavailable" : money(account.pending)}</p>
        {account.payouts?.length ? <ul className="fv-records">{account.payouts.map(payout => <li key={payout.id}>
          {money(payout.amount)} · {payout.status.replaceAll("_", " ")}
        </li>)}</ul> : <p>{account.payouts === null ? "Stripe payout history is unavailable." : "Stripe has reported no payouts."}</p>}
      </div>)}
    </WorkspacePanel> : null}
    <div className="fv-finance-grid">
      <Metric icon="earnings" label="Gross service collected" value={money(data.grossService)} note="Individual deposits and balances before refunds and fees" />
      <Metric icon="requests" label="Customer payments" value={money(data.captured)} note="After refunds, including booking fees" />
      <Metric icon="clock" label="Pending release" value={money(data.pending)} note={`${money(data.held)} separately held until completion`} />
      <Metric icon="earnings" label="Released funds" value={money(data.available)} note="Before Stripe payout eligibility checks" />
      <Metric icon="overview" label="Paid out" value={money(data.paidOut)} note="Provider marked paid" />
    </div>
    <section className="fv-card fv-stack">
      <h2>Payment readiness</h2>
      <p><strong>{connectionStatus}</strong> · {connectionReason}</p>
      {!data.seller && <SandboxConnectPanel status="No Stripe sandbox account is associated yet." notice={query.connect}
        canCreate={config.legacySelfOnboarding && business.status !== "suspended"} />}
      {data.seller && <SandboxConnectPanel accountId={data.seller.account_id} status={connectionReason} notice={query.connect} ready={data.seller.active && !data.seller.paused_reason} />}
    </section>
    {!data.seller ? <section className="fv-card fv-stack"><h2>Sandbox payout history</h2><p>No sandbox payouts yet.</p></section> : <>
    <section className="fv-card fv-stack">
      <h2>Payout controls</h2>
      {data.seller.paused_reason && <p role="status">{data.seller.paused_reason}</p>}
      {trust.restrictedCases.length > 0 && <div>
        <p>Payouts for these appointments are restricted while their cases are reviewed.</p>
        <ul>{trust.restrictedCases.map(item => <li key={item.id}>
          <Link href={`/support/${item.id}`}>{caseLabels[item.kind]}</Link> · {trustLabel(item.status)}
        </li>)}</ul>
      </div>}
      {trust.providerRestrictions.length > 0 && <ul>{trust.providerRestrictions.map(item => <li key={`${item.booking}-${item.reason}`}>
        <Link href={`/pro/appointments/${item.booking}`}>{item.reason}</Link>
      </li>)}</ul>}
      <p>Standard sandbox payouts run on the configured schedule when funds are eligible. The platform adds no standard cashout fee.</p>
      <p className="muted small">Standard payout control: once funds are settled, released and eligible, the protected worker schedules the payout automatically. Pending or disputed funds cannot be requested manually.</p>
      {query.notice === "unavailable" && <p role="status">An instant payout is unavailable. Request an updated quote when your destination and funds are eligible.</p>}
      {query.notice === "queued" && <p role="status">Test payout requested. It is pending provider processing.</p>}
      {data.seller.instant_destination && !data.seller.paused_reason && config.instantCap > 0 && !data.quote &&
        <form action={requestInstantQuote}><button className="fv-action fv-action--secondary">Check instant cashout</button></form>}
      {data.quote && <div className="fv-stack">
        <p>{money(data.quote.gross)} eligible · {money(data.quote.fee)} processor cost · {money(data.quote.net)} estimated receipt.</p>
        <p>{data.quote.destination_last4 ? `Stripe test destination ending in ${data.quote.destination_last4}` : "Eligible Stripe test destination"}</p>
        <p>Stripe will report the payout arrival estimate after initiation. Timing can vary.</p>
        <form action={approveInstantQuote.bind(null, data.quote.id)} className="fv-stack">
          <label className="check-label"><input type="checkbox" name="cashout-consent" required /> I agree to this sandbox cashout amount and fee.</label>
          <button className="fv-action">Request sandbox instant payout</button>
        </form>
      </div>}
    </section>
    <section className="fv-card fv-stack">
      <h2>Transaction history</h2>
      {!data.charges.length && <p>No sandbox transactions yet.</p>}
      {!!data.charges.length && <ul className="fv-records">{data.charges.map(item => <li key={item.id} className="fv-ledger-row">
        <div><strong>{item.phase === "deposit" ? "Deposit and booking fee" : "Remaining balance"}</strong>
          <p className="small muted">{bookingTime(item.recorded_at.toISOString(), business.timezone)} · {item.disposition.replaceAll("_", " ")}</p>
          <Link href={`/pro/appointments/${item.booking_id}`}>Booking {item.booking_id.slice(0, 8).toUpperCase()}</Link>
          {item.receipt_url && <> · <a href={item.receipt_url} target="_blank" rel="noreferrer">Receipt</a></>}
        </div>
        <div><strong>{money(item.gross)} gross</strong>
          {item.external_refunded > 0 && <p className="small">{money(item.external_refunded)} refunded</p>}
          {item.seller_net != null && <p className="small">{money(item.seller_net)} net · {money(item.service_processing ?? 0)} processing
            {!!item.commission && ` · ${money(item.commission)} adjustment`}{!!item.reversed && ` · ${money(item.reversed)} reversed`}</p>}
        </div>
      </li>)}</ul>}
    </section>
    {publishableKey && data.seller.active && !data.seller.paused_reason && business.status !== "suspended" &&
      <SandboxSellerDashboard key={data.seller.account_id} publishableKey={publishableKey} />}
    <section className="fv-card fv-stack">
      <h2>Sandbox payout history</h2>
      {!data.payouts.length && <p>No sandbox payouts yet.</p>}
      {!!data.payouts.length && <ul className="fv-records">{data.payouts.map(item => <li key={item.job_id} className="fv-ledger-row">
        <div><strong>{item.method === "instant" ? "Instant payout" : "Standard payout"}</strong>
          <p className="small muted">{bookingTime(item.created_at.toISOString(), business.timezone)}{item.destination_last4 && ` · Destination ending in ${item.destination_last4}`}</p>
        </div>
        <div><strong>{money(item.net)} · {item.status.replaceAll("_", " ")}</strong>
          {item.arrival_at && (item.status === "pending" || item.status === "in_transit") &&
            <p className="small muted">Stripe estimate {bookingTime(item.arrival_at.toISOString(), business.timezone)}</p>}
        </div>
      </li>)}</ul>}
    </section>
    </>}</>;
}
