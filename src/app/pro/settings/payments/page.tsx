import Link from "next/link";
import { SandboxSellerDashboard } from "@/components/sandbox-seller-dashboard";
import { SandboxConnectPanel } from "@/components/sandbox-connect-panel";
import { getOwnBusiness } from "@/lib/session";
import { sandboxConfig, sandboxPublishableKey } from "@/lib/stripe-sandbox/config";
import { one, sandboxDb, type Seller } from "@/lib/stripe-sandbox/store";

export default async function PaymentSettings({ searchParams }: { searchParams: Promise<{ connect?: string }> }) {
  const business = await getOwnBusiness();
  const { connect } = await searchParams;
  if (!business) return <><h1>Payment settings</h1><Link href="/pro/setup">Set up your business</Link></>;
  let seller: Seller | undefined;
  let error = false;
  let enabled = false;
  try {
    const config = sandboxConfig();
    enabled = !!config;
    if (config) seller = await sandboxDb(config, db => one<Seller>(db,
      "select * from stripe_sandbox.sellers where business_id=$1", [business.id]));
  } catch {
    error = true;
  }
  const publishableKey = sandboxPublishableKey();
  return <>
    <h1>Payment settings</h1>
    {error ? <p role="status">Payment settings are temporarily unavailable.</p> : enabled ?
      <SandboxConnectPanel
        accountId={seller?.account_id}
        ready={!!seller?.active && !seller.paused_reason}
        notice={connect}
        status={seller?.paused_reason ?? (seller?.active ? "Ready for sandbox payments and standard payouts." : "Complete Stripe verification to enable sandbox payments.")}
      /> : <p>Stripe sandbox payments are disabled in this environment.</p>}
    {publishableKey && seller?.active && !seller.paused_reason && business.status !== "suspended" &&
      <SandboxSellerDashboard key={seller.account_id} publishableKey={publishableKey} />}
    {business.status === "draft" && <Link className="button secondary" href="/pro/setup">Resume setup</Link>}
    <Link href="/pro/earnings">View earnings</Link>
  </>;
}
