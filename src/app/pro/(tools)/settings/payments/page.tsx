import { AveeyaAction, PageHeading } from "@/components/favored/ui";
import Link from "next/link";
import { SandboxConnectPanel } from "@/components/sandbox-connect-panel";
import { getOwnBusiness } from "@/lib/session";
import { sandboxConfig } from "@/lib/stripe-sandbox/config";
import { one, sandboxDb, type Seller } from "@/lib/stripe-sandbox/store";

export default async function PaymentSettings({ searchParams }: { searchParams: Promise<{ connect?: string }> }) {
  const business = await getOwnBusiness();
  const { connect } = await searchParams;
  if (!business) return <><h1>Payment settings</h1><Link href="/pro/setup">Set up your business</Link></>;
  let seller: Seller | undefined;
  let error = false;
  let enabled = false;
  let canCreate = false;
  try {
    const config = sandboxConfig();
    enabled = !!config;
    canCreate = !!config?.legacySelfOnboarding && business.status !== "suspended";
    if (config) seller = await sandboxDb(config, db => one<Seller>(db,
      "select * from stripe_sandbox.sellers where business_id=$1", [business.id]));
  } catch {
    error = true;
  }
  return <>
    <PageHeading title="Payment settings" description="Manage Stripe verification and payout access."
      back={{ href: "/pro/settings", label: "Profile settings" }} actions={<AveeyaAction variant="secondary" href="/pro/earnings">View earnings</AveeyaAction>} />
    {error ? <p role="status">Payment settings are temporarily unavailable.</p> : enabled ?
      <SandboxConnectPanel
        accountId={seller?.account_id}
        ready={!!seller?.active && !seller.paused_reason}
        canCreate={canCreate}
        notice={connect}
        status={seller?.paused_reason ?? (seller?.active ? "Ready for sandbox payments and standard payouts." :
          seller ? "Complete Stripe verification to enable sandbox payments." : "No Stripe sandbox account is associated yet.")}
      /> : <p>Stripe sandbox payments are disabled in this environment.</p>}
    {business.status === "draft" && <Link className="fv-action fv-action--secondary" href="/pro/setup">Resume setup</Link>}
  </>;
}
