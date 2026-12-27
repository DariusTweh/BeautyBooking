import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SetupContinue, SetupPublish } from "@/components/setup-controls";
import { SchedulingSettingsForm } from "@/components/scheduling-forms";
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

  return <>
    <header className="workspace-heading">
      <div><h1>Set up your stylist workspace</h1><p className="muted">Your progress is saved as you go.</p></div>
      <Link href="/pro" className="button secondary">Open private dashboard</Link>
    </header>
    <ol className="setup-steps" aria-label="Setup progress">
      <li>Account</li>
      {steps.map((label, index) => <li key={label} aria-current={step === index ? "step" : undefined}>{label}</li>)}
    </ol>
    <section className="panel stack">
      <h2>{steps[step]}</h2>
      {!business && <StylistSetupForm timezones={["UTC", ...Intl.supportedValuesOf("timeZone")]} />}
      {step === 1 && <>
        <p>Create your menu manually, use a specialty template, or import services from a CSV.</p>
        <div className="actions">
          <Link className="button secondary" href="/pro/services">Start fresh or use templates</Link>
          <Link className="button secondary" href="/pro/services?start=import">Import services</Link>
        </div>
      </>}
      {step === 2 && <>
        <p>Set the time zone and hours clients can request. Add breaks, exceptions or time off as needed.</p>
        <Link className="button secondary" href="/pro/calendar/availability">Set availability</Link>
      </>}
      {step === 3 && <SchedulingSettingsForm hold={policies?.data?.hold_minutes} terms={policies?.data?.cancellation_terms} />}
      {step === 4 && <>
        <p>Review your services, prices and appointment times on a private preview of your booking page.</p>
        <Link className="button secondary" href="/pro/setup/preview">Preview booking page</Link>
      </>}
      {step === 5 && <>
        {process.env.STRIPE_SANDBOX_ENABLED === "true" ? <>
          <p>Complete Stripe verification and refresh your payment status. You can keep working in your private dashboard while Stripe verifies your account.</p>
          <Link className="button secondary" href="/pro/settings/payments">Open Payment settings</Link>
        </> : <p>Stripe payments are disabled in this environment. You can publish a request-to-book page.</p>}
      </>}
      {business && step === 6 && <SetupPublish visibility={business.visibility} />}
      {step > 0 && step < 6 && <SetupContinue key={step} step={step} />}
    </section>
  </>;
}
