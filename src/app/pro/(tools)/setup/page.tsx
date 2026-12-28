import { AveeyaAction, PageHeading } from "@/components/favored/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SetupContinue, SetupPublish } from "@/components/setup-controls";
import { SchedulingSettingsForm } from "@/components/scheduling-forms";
import { StylistPolicyEditor } from "@/components/stylist-policy-editor";
import { StylistSetupForm } from "@/components/stylist-setup-form";
import { getOwnBusiness, requireIdentity } from "@/lib/session";

export const metadata: Metadata = { title: "Set up your stylist workspace" };

const steps = ["Business and specialty", "Services", "Availability", "Booking policies", "Preview booking page", "Stripe verification", "Publish"];

export default async function StylistSetup() {
  const business = await getOwnBusiness();
  if (business && business.status !== "draft") redirect("/pro");
  const step = business ? business.setup_step ?? 1 : 0;
  const { client } = await requireIdentity();
  const policies = business && step === 3 ? await client.from("booking_settings").select("*").eq("business_id", business.id).maybeSingle() : null;

  const structured = business && step === 3 ? await client.rpc("stylist_policy_workspace",{service:null}) : null;

  return <>
    <PageHeading title="Set up your stylist workspace" description="Your progress is saved as you go."
      actions={<AveeyaAction variant="secondary" href="/pro">Open private dashboard</AveeyaAction>} />
    <ol className="fv-progress" aria-label="Setup progress">
      <li>Account</li>
      {steps.map((label, index) => <li key={label} aria-current={step === index ? "step" : undefined}>{label}</li>)}
    </ol>
    <section className="fv-card fv-stack">
      <h2>{steps[step]}</h2>
      {!business && <StylistSetupForm timezones={["UTC", ...Intl.supportedValuesOf("timeZone")]} />}
      {step === 1 && <>
        <p>Create your menu manually, use a specialty template, or import services from a CSV. Your existing profile details carry through to the booking page.</p>
        <div className="fv-actions">
          <Link className="fv-action fv-action--secondary" href="/pro/services">Start fresh or use templates</Link>
          <Link className="fv-action fv-action--secondary" href="/pro/services?start=import">Import services</Link>
          <Link href="/pro/settings">Review public profile</Link>
        </div>
      </>}
      {step === 2 && <>
        <p>Set the time zone and hours clients can request. Add breaks, exceptions or time off as needed.</p>
        <Link className="fv-action fv-action--secondary" href="/pro/calendar/availability">Set availability</Link>
      </>}
      {step === 3 && <>
        {structured?.data && <StylistPolicyEditor service={null} view={structured.data} />}
        <details><summary>Appointment hold and Checkout terms</summary><SchedulingSettingsForm hold={policies?.data?.hold_minutes} terms={policies?.data?.cancellation_terms} /></details>
      </>}
      {step === 4 && <>
        <p>Review your services, prices and appointment times on a private preview of your booking page.</p>
        <Link className="fv-action fv-action--secondary" href="/pro/setup/preview">Preview booking page</Link>
      </>}
      {step === 5 && <>
        {process.env.STRIPE_SANDBOX_ENABLED === "true" ? <>
          <p>Stripe verification is separate from your booking page. You can finish setup and publish a request-to-book page while Stripe verifies your account. Paid checkout requires an eligible account.</p>
          <Link className="fv-action fv-action--secondary" href="/pro/settings/payments">Open Payment settings</Link>
        </> : <p>Stripe payments are disabled in this environment. You can publish a request-to-book page.</p>}
      </>}
      {business && step === 6 && <SetupPublish visibility={business.visibility} />}
      {step > 0 && step < 6 && <SetupContinue key={step} step={step} />}
    </section>
  </>;
}
