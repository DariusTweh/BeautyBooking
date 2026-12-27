import Link from "next/link";
import { redirect } from "next/navigation";
import { approveInstantQuote, requestInstantQuote } from "@/app/stripe-sandbox-actions";
import { bookingTime, localDate } from "@/lib/booking-format";
import { money } from "@/lib/format";
import { getOwnBusiness } from "@/lib/session";
import { sandboxConfig } from "@/lib/stripe-sandbox/config";
import { loadEarnings } from "@/lib/stripe-sandbox/earnings";

const payoutStatus: Record<string, string> = {
  reserved: "Queued", pending: "Pending", in_transit: "In transit", paid: "Paid",
  failed: "Failed", canceled: "Canceled", review: "Under review",
};

export default async function Earnings({ searchParams }: { searchParams: Promise<{ cashout?: string; notice?: string; connect?: string }> }) {
  const [business, query] = await Promise.all([getOwnBusiness(), searchParams]);
  if (!business) return <><h1>Earnings</h1><Link href="/pro/setup">Set up your business</Link></>;
  if (query.connect) redirect(`/pro/settings/payments?connect=${encodeURIComponent(query.connect)}`);
  try {
    const config = sandboxConfig();
    if (!config) return <><h1>Earnings</h1><p>Sandbox payments are disabled in this environment.</p></>;
    const data = await loadEarnings(config, business.id, query.cashout);
    const entries = [
      ["Available for payout", data.available === null ? "Unavailable" : money(data.available), "Settled booking funds eligible for payout."],
      ["Pending settlement", money(data.pending), "Booking funds waiting for processing or transfer settlement. Fees may still apply."],
      ["Deposits held until appointment completion", money(data.held), "Deposits collected for appointments that are still open."],
      ["Net earnings", money(data.net), "Released booking funds after processing fees, commission, reversals and recorded payout fees."],
    ];
    return <>
      <header className="workspace-heading"><div><h1>Earnings</h1><p className="muted">Sandbox payments</p></div>
        <Link href="/pro/settings/payments" className="button secondary">Payment settings</Link>
      </header>
      {!data.seller && <p>Connect Stripe in Payment settings to receive sandbox payments.</p>}
      {(!data.historyVerified || data.available === null) && <p role="status">Stripe is temporarily unavailable. Some balances or payout statuses could not be verified.</p>}
      <dl className="earnings-grid">
        {entries.map(([label, value, detail]) => <div key={label}><dt>{label}</dt><dd>{value}</dd><p>{detail}</p></div>)}
      </dl>
      <section className="panel stack">
        <h2>Next scheduled payout</h2>
        <p>{data.next?.arrival ? `${money(data.next.amount)} · Estimated arrival ${data.next.arrival.toISOString().slice(0, 10)}` : "No confirmed arrival date yet."}</p>
        {data.processing > 0 && <p>{money(data.processing)} from completed appointments is awaiting release.</p>}
        {data.review > 0 && <p>{money(data.review)} is under review. <Link href="/pro/trust">View booking restrictions</Link>.</p>}
        {data.seller?.active === false || data.seller?.paused_reason ? <p>Payouts are paused. Check Payment settings for details.</p> : null}
        {query.notice === "unavailable" && <p role="status">An instant payout is unavailable. Request an updated quote when your destination and funds are eligible.</p>}
        {query.notice === "queued" && <p role="status">Test payout requested. It is pending provider processing.</p>}
        {data.seller?.instant_destination && !data.seller.paused_reason && config.instantCap > 0 && !data.quote &&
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
        <h2>Payout history</h2>
        {!data.history.length && <p>{data.historyVerified ? "No payouts yet." : "Payout history could not be verified."}</p>}
        <ul className="workspace-list">{data.history.map(item => <li key={item.id}>
          <div><strong>{money(item.amount)}</strong> · {item.method === "instant" ? "Instant" : "Standard"} payout
            <p className="muted small">{localDate(item.created, business.timezone)}{item.bookingLinked ? "" : " · Stripe account payout · booking link unavailable"}</p>
          </div>
          <span className="status">{payoutStatus[item.status] ?? item.status}</span>
        </li>)}</ul>
      </section>
      <section className="panel stack">
        <h2>Appointment payments</h2>
        {!data.charges.length && <p>No appointment payments yet.</p>}
        <ul className="workspace-list">{data.charges.map(item => <li key={item.id}>
          <div><Link href={`/pro/appointments/${item.booking_id}`}>{item.phase === "deposit" ? "Deposit and protection" : "Remaining balance"}</Link>
            <p className="muted small">{bookingTime(item.recorded_at.toISOString(), business.timezone)} · {item.disposition.replaceAll("_", " ")}</p>
          </div>
          <div>{money(item.gross)}{item.external_refunded > 0 && <p>{money(item.external_refunded)} refunded</p>}
            {item.receipt_url && <a href={item.receipt_url} target="_blank" rel="noreferrer">Receipt</a>}
          </div>
        </li>)}</ul>
      </section>
    </>;
  } catch (error) {
    console.error("[sandbox-earnings-load]", error instanceof Error ? error.name : "Unknown error");
    return <><h1>Earnings</h1><p role="status">Payment records are temporarily unavailable. Refresh to try again.</p><Link href="/pro/settings/payments">Payment settings</Link></>;
  }
}
