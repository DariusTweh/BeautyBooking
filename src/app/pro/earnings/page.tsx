import Link from "next/link";
import { notFound } from "next/navigation";
import { approveInstantQuote, requestInstantQuote } from "@/app/stripe-sandbox-actions";
import { bookingTime } from "@/lib/booking-format";
import { money } from "@/lib/format";
import { getOwnBusiness } from "@/lib/session";
import { sandboxConfig, sandboxPublishableKey } from "@/lib/stripe-sandbox/config";
import { eligibleLots } from "@/lib/stripe-sandbox/payouts";
import { one, sandboxDb, type Seller } from "@/lib/stripe-sandbox/store";
import { rowId } from "@/lib/validation";
import { caseLabels, readTrust, trustLabel } from "@/lib/trust";
import { SandboxSellerDashboard } from "@/components/sandbox-seller-dashboard";
import { SandboxConnectPanel } from "@/components/sandbox-connect-panel";

export default async function Earnings({ searchParams }: { searchParams: Promise<{ cashout?: string; notice?: string; connect?: string }> }) {
  const business = await getOwnBusiness();
  const query = await searchParams;
  if (!business) notFound();
  let config: ReturnType<typeof sandboxConfig>;
  try {
    config = sandboxConfig();
  } catch (error) {
    console.error("[sandbox-earnings-config]", error instanceof Error ? error.message : "Unknown configuration error");
    return <>
      <Link className="back-link" href="/pro/calendar">← Back to calendar</Link>
      <h1>Sandbox earnings</h1>
      <section className="panel stack">
        <h2>Sandbox setup needs attention</h2>
        <p role="status">Stripe sandbox settings are invalid for this deployment. Earnings and onboarding will be available once the staging configuration is corrected.</p>
      </section>
    </>;
  }
  if (!config) return <><h1>Sandbox earnings</h1><section className="panel stack"><p>Stripe sandbox payments are disabled for this staging environment.</p></section></>;
  let data: Awaited<ReturnType<typeof loadEarnings>>;
  try {
    data = await loadEarnings(config, business.id, query);
  } catch (error) {
    console.error("[sandbox-earnings-load]", error instanceof Error ? error.message.slice(0, 180) : "unknown error");
    return <><h1>Sandbox earnings</h1><section className="panel stack"><h2>Payment data unavailable</h2>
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
    <Link className="back-link" href="/pro/calendar">← Back to calendar</Link>
    <h1>Sandbox earnings</h1>
    <section className="panel stack">
      <h2>Payment readiness</h2>
      <p><strong>{connectionStatus}</strong> · {connectionReason}</p>
      <p>{money(data.pending)} pending release · {money(data.available)} released funds</p>
      <p>{data.payouts.length} payout records · {data.charges.length} transactions</p>
      {!data.seller && <SandboxConnectPanel status="No Stripe sandbox account is associated yet." notice={query.connect} />}
      {data.seller && <SandboxConnectPanel accountId={data.seller.account_id} status={connectionReason} notice={query.connect} ready={data.seller.active && !data.seller.paused_reason} />}
    </section>
    {!data.seller ? <section className="panel stack"><h2>Sandbox payout history</h2><p>No sandbox payouts yet.</p></section> : <>
    <section className="panel stack">
      <p>{money(data.captured)} customer payments captured after refunds (includes protection fees)</p>
      <p>{money(data.held)} service funds held until appointment completion</p>
      <p>{money(data.pending)} service funds pending settlement or release (before fees until release is calculated)</p>
      <p>{money(data.available)} released booking funds before provider eligibility checks</p>
      <p>{money(data.paidOut)} paid out</p>
      {data.seller.paused_reason && <p role="status">{data.seller.paused_reason}</p>}
      {trust.restrictedCases.length > 0 && <div>
        <p>Payouts for these appointments are restricted while their cases are reviewed.</p>
        <ul>{trust.restrictedCases.map(item => <li key={item.id}>
          <Link href={`/support/${item.id}`}>{caseLabels[item.kind]}</Link> · {trustLabel(item.status)}
        </li>)}</ul>
      </div>}
      {trust.providerRestrictions.length > 0 && <ul>{trust.providerRestrictions.map(item => <li key={`${item.booking}-${item.reason}`}>
        <Link href={`/pro/calendar/${item.booking}`}>{item.reason}</Link>
      </li>)}</ul>}
      <p>Standard sandbox payouts run on the configured schedule when funds are eligible. The platform adds no standard cashout fee.</p>
      <p className="muted small">Standard payout control: once funds are settled, released and eligible, the protected worker schedules the payout automatically. Pending or disputed funds cannot be requested manually.</p>
      {query.notice === "unavailable" && <p role="status">An instant payout is unavailable. Request an updated quote when your destination and funds are eligible.</p>}
      {query.notice === "queued" && <p role="status">Test payout requested. It is pending provider processing.</p>}
      {data.seller.instant_destination && !data.seller.paused_reason && config.instantCap > 0 && !data.quote &&
        <form action={requestInstantQuote}><button className="button secondary">Check instant cashout</button></form>}
      {data.quote && <div className="stack">
        <p>{money(data.quote.gross)} eligible · {money(data.quote.fee)} processor cost · {money(data.quote.net)} estimated receipt.</p>
        <p>{data.quote.destination_last4 ? `Stripe test destination ending in ${data.quote.destination_last4}` : "Eligible Stripe test destination"}</p>
        <p>Stripe will report the payout arrival estimate after initiation. Timing can vary.</p>
        <form action={approveInstantQuote.bind(null, data.quote.id)} className="stack">
          <label className="check-label"><input type="checkbox" name="cashout-consent" required /> I agree to this sandbox cashout amount and fee.</label>
          <button className="button">Request sandbox instant payout</button>
        </form>
      </div>}
    </section>
    <section className="panel stack">
      <h2>Transaction history</h2>
      {!data.charges.length && <p>No sandbox transactions yet.</p>}
      {data.charges.map((item) => <p key={item.id}>{item.phase === "deposit" ? "Deposit and protection" : "Remaining balance"} · {money(item.gross)} · {item.disposition.replaceAll("_", " ")}
        {item.external_refunded > 0 && ` · ${money(item.external_refunded)} refunded`}
        {item.receipt_url && <> · <a href={item.receipt_url} target="_blank" rel="noreferrer">Receipt</a></>}
      </p>)}
    </section>
    {publishableKey && data.seller.active && !data.seller.paused_reason && business.status !== "suspended" &&
      <SandboxSellerDashboard key={data.seller.account_id} publishableKey={publishableKey} />}
    <section className="panel stack">
      <h2>Sandbox payout history</h2>
      {!data.payouts.length && <p>No sandbox payouts yet.</p>}
      {data.payouts.map((item) => <p key={item.job_id}>{item.method} · {money(item.net)} net · {item.status.replaceAll("_"," ")}
        {item.arrival_at && ` · Stripe estimate ${bookingTime(item.arrival_at.toISOString(), business.timezone)}`}
      </p>)}
    </section>
    </>}</>;
}

async function loadEarnings(config: NonNullable<ReturnType<typeof sandboxConfig>>, businessId: string, query: { cashout?: string }) {
  return sandboxDb(config, async (db) => {
    const seller = await one<Seller>(db, "select * from stripe_sandbox.sellers where business_id=$1", [businessId]);
    const payouts = await db.query<{ job_id: string; method: string; gross: number; net: number; status: string; arrival_at: Date | null }>(
      "select job_id,method,gross,net,status,arrival_at from stripe_sandbox.payouts where business_id=$1 order by created_at desc limit 30",
      [businessId],
    );
    const lots = seller ? await eligibleLots(db, businessId) : [];
    const quote = rowId.safeParse(query.cashout).success ? await one<{ id: string; gross: number; fee: number; net: number; destination_last4: string | null }>(db,
      `select id,gross,fee,net,destination_last4 from stripe_sandbox.payout_quotes
      where id=$1 and business_id=$2 and expires_at>now() and consent_at is null`, [query.cashout, businessId]) : undefined;
    const totals = await one<{ captured: number; held: number; pending: number; paid_out: number }>(db, `select
      coalesce(sum(c.gross-c.external_refunded) filter (where c.disposition='accepted'),0)::integer captured,
      coalesce(sum(s.deposit) filter (where c.phase='deposit' and c.disposition='accepted'
        and c.external_refunded=0 and b.status in ('confirmed','in_progress')),0)::integer held,
      coalesce(sum(coalesce(t.amount,case when c.phase='deposit' then s.deposit else s.labor+s.materials-s.deposit end))
        filter (where b.status='completed' and c.disposition='accepted' and c.external_refunded=0
          and (t.job_id is null or (t.amount>0 and not t.connected_available))),0)::integer pending,
      (select coalesce(sum(p.net),0)::integer from stripe_sandbox.payouts p where p.business_id=$1 and p.status='paid') paid_out
      from stripe_sandbox.charges c join stripe_sandbox.checkouts ck on ck.id=c.checkout_id
      join stripe_sandbox.snapshots s on s.id=ck.snapshot_id join stripe_sandbox.booking_status b on b.id=c.booking_id
      left join stripe_sandbox.transfers t on t.charge_id=c.id where s.business_id=$1`, [businessId]);
    const charges = seller ? (await db.query<{ id: string; phase: string; gross: number; disposition: string; recorded_at: Date; receipt_url: string | null; external_refunded: number }>(
      "select c.id,c.phase,c.gross,c.disposition,c.recorded_at,to_jsonb(c)->>'receipt_url' receipt_url,c.external_refunded from stripe_sandbox.charges c join stripe_sandbox.checkouts ck on ck.id=c.checkout_id join stripe_sandbox.snapshots s on s.id=ck.snapshot_id where s.business_id=$1 order by c.recorded_at desc limit 30",
      [businessId],
    )).rows : [];
    return { seller, payouts: payouts.rows, charges, available: lots.reduce((sum, lot) => sum + lot.available, 0), pending: totals?.pending ?? 0, held: totals?.held ?? 0, captured: totals?.captured ?? 0, paidOut: totals?.paid_out ?? 0, quote };
  });
}
