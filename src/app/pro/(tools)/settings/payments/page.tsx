import { BalanceMethodSettings } from "@/components/appointment-invoice";
import { defaultBalanceMethods } from "@/lib/appointment-invoice";
import { requireIdentity } from "@/lib/session";
import { AveeyaAction, PageHeading } from "@/components/favored/ui";
import Link from "next/link";
import { ContinueStripeSetup } from "@/components/favored/continue-stripe-setup";
import { SandboxConnectPanel } from "@/components/sandbox-connect-panel";
import { getOwnBusiness } from "@/lib/session";
import { inspectConnectedAccount, type ConnectedReadiness } from "@/lib/stripe-sandbox/connect";
import { inspectSandboxMerchant } from "@/lib/stripe-sandbox/merchant";
import { canEnrollSandboxMerchant, sandboxConfig, stripeClient } from "@/lib/stripe-sandbox/config";
import { merchantForOnboarding } from "@/lib/stripe-sandbox/merchant-enrollment";
import { startSandboxMerchantSetup, setSandboxMerchantDailyPayouts } from "@/app/stripe-sandbox-actions";
import { one, sandboxDb, type Seller } from "@/lib/stripe-sandbox/store";

export default async function PaymentSettings({ searchParams }: { searchParams: Promise<{ connect?: string }> }) {
  const business = await getOwnBusiness();
  const { connect } = await searchParams;
  if (!business) return <><h1>Payment settings</h1><Link href="/pro/setup">Set up your business</Link></>;
  const { client } = await requireIdentity();
  const methods = await client.from("booking_settings").select("balance_methods").eq("business_id", business.id).maybeSingle();
  let seller: Seller | undefined;
  let sellerReadiness: ConnectedReadiness | undefined;
  let merchant: Awaited<ReturnType<typeof inspectSandboxMerchant>> | undefined;
  let error = false;
  let enabled = false;
  let directEnrollment = false;
  let legacySelfOnboarding = false;
  let merchantSelfOnboarding = false;
  try {
    const config = sandboxConfig();
    enabled = !!config;
    legacySelfOnboarding = config?.legacySelfOnboarding ?? false;
    merchantSelfOnboarding = !!config && canEnrollSandboxMerchant(config, business.id);
    if (config) seller = await sandboxDb(config, db => one<Seller>(db,
      "select * from stripe_sandbox.sellers where business_id=$1", [business.id]));
    if (config && seller) {
      sellerReadiness = await inspectConnectedAccount(stripeClient(config), config, seller.account_id).catch(() => undefined);
    }
    directEnrollment = !!config?.direct?.businesses.includes(business.id);
    if (config && (directEnrollment || merchantSelfOnboarding)) {
      const link = await sandboxDb(config, db => merchantForOnboarding(db,config,business.id));
      if (link) merchant = await inspectSandboxMerchant(stripeClient(config), link.account_id);
    }
  } catch {
    error = true;
  }
  const canOnboard = business.status !== "suspended";
  return <>
    <PageHeading title="Payment settings" description="Manage Stripe verification and payout access."
      back={{ href: "/pro/settings", label: "Profile settings" }} actions={<AveeyaAction variant="secondary" href="/pro/earnings">View earnings</AveeyaAction>} />
    {!methods.error && <BalanceMethodSettings methods={methods.data?.balance_methods ?? defaultBalanceMethods} />}
    {connect === "unavailable" && <p className="fv-feedback fv-error" role="status">Stripe could not open onboarding. Try again shortly.</p>}
    {connect === "return" && <p role="status">Check the Stripe verification status below. Stripe may still be reviewing submitted details.</p>}
    {error && <p role="status">Some payment settings are temporarily unavailable.</p>}
    {enabled && (seller || (!directEnrollment && !merchantSelfOnboarding && !error)) &&
      <SandboxConnectPanel
        accountId={seller?.account_id}
        ready={!!seller?.active && !seller.paused_reason}
        notice={connect}
        canContinue={canOnboard && (sellerReadiness?.verificationIncomplete ?? (!!seller && !seller.active))}
        canCreate={canOnboard && legacySelfOnboarding && !directEnrollment && !merchantSelfOnboarding}
        status={sellerReadiness?.reason ?? seller?.paused_reason ?? (seller?.active ? "Ready for sandbox payments and standard payouts." :
          seller || legacySelfOnboarding ? "Complete Stripe verification to enable sandbox payments." :
          "Ask Favored support to link your existing Stripe-managed sandbox merchant.")}
      />}
    {!enabled && !error && <p>Stripe sandbox payments are disabled in this environment.</p>}
    {directEnrollment && !merchant && !error && <p role="status">Ask Favored support to link your existing Stripe-managed sandbox merchant.</p>}
    {canOnboard && merchantSelfOnboarding && !directEnrollment && !merchant && !error && <section className="fv-card fv-stack">
      <h2>Stripe-managed sandbox payments</h2>
      <form action={startSandboxMerchantSetup}><button type="submit" className="fv-action fv-action--secondary">Connect Stripe</button></form>
    </section>}
    {merchant && <section className="fv-card fv-stack">
      <h2>Direct-charge sandbox merchant</h2>
      <p>Card payments · {merchant.cardPayments ?? "Unavailable"} · Payouts · {merchant.payouts ?? "Unavailable"}</p>
      {merchant.schedule && <p>Stripe payout schedule · {merchant.schedule}</p>}
      {merchant.requirements.actionRequired > 0 && <p>Stripe requires additional verification information.</p>}
      {merchant.requirements.underReview > 0 && <p>Stripe is reviewing verification information.</p>}
      {!merchant.compatible && <p role="status">Contact support to review this merchant’s Stripe configuration.</p>}
      {canOnboard && merchant.compatible && merchant.requirements.actionRequired > 0 && <ContinueStripeSetup kind="merchant" />}
      {canOnboard && merchant.compatible && merchant.payouts === "active" && merchant.schedule !== "daily" &&
        <form action={setSandboxMerchantDailyPayouts}><button type="submit" className="fv-action fv-action--secondary">Set daily automatic payouts</button></form>}
      {merchant.ready && <a href="https://dashboard.stripe.com/" rel="noreferrer">Open Stripe Dashboard</a>}
    </section>}
    {business.status === "draft" && <Link className="fv-action fv-action--secondary" href="/pro/setup">Resume setup</Link>}
  </>;
}
