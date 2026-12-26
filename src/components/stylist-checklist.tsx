import Link from "next/link";
import type { Tables } from "@/lib/database.types";
import { requireIdentity } from "@/lib/session";
import { weeklyServiceFit } from "@/lib/weekly-service-fit";

type Step = {
  label: string;
  status: "Done" | "To do" | "Optional" | "Unavailable" | "Needs attention";
  href: string;
  action: string;
  description: string;
};

export async function StylistChecklist({ business }: { business: Tables<"businesses"> }) {
  const { client } = await requireIdentity();
  const [services, hours, policy] = await Promise.all([
    client.from("services").select("duration_minutes,buffer_minutes").eq("business_id", business.id).eq("active", true),
    client.from("availability_rules").select("weekday,opens,closes").eq("business_id", business.id),
    client.from("booking_settings").select("cancellation_terms").eq("business_id", business.id).maybeSingle(),
  ]);
  const hoursNeedAttention = !!(hours.data?.length && services.data?.length &&
    weeklyServiceFit(hours.data, services.data).some((fits) => !fits));
  const steps: Step[] = [
    {
      label: "Business details",
      status: business.work_location_type && business.specialty ? "Done" : "To do",
      href: "/pro/settings",
      action: "Edit business details",
      description: "Set your name, specialty and where you work.",
    },
    {
      label: "Services",
      status: services.error ? "Unavailable" : services.data.length ? "Done" : "To do",
      href: "/pro/services",
      action: "Manage services",
      description: "Add an active service with a price and duration.",
    },
    {
      label: "Availability",
      status: hours.error ? "Unavailable" : hoursNeedAttention ? "Needs attention" : hours.data.length ? "Done" : "To do",
      href: "/pro/calendar/availability",
      action: "Set availability",
      description: hoursNeedAttention ? "One or more services don’t fit your recurring hours." : "Add weekly hours for appointments.",
    },
    {
      label: "Booking policies",
      status: policy.error ? "Unavailable" : policy.data?.cancellation_terms.trim() ? "Done" : "To do",
      href: "/pro/calendar/availability#booking-policies",
      action: "Review booking policies",
      description: "Set the cancellation terms customers see with a quote.",
    },
    {
      label: "Profile introduction",
      status: business.bio.trim() ? "Done" : "Optional",
      href: "/pro/settings",
      action: "Edit introduction",
      description: "Add a short introduction whenever you’re ready.",
    },
    {
      label: "Payments",
      status: "Optional",
      href: "/pro/trust",
      action: "View payment setup",
      description: "Open Trust and payments to check Stripe status or start setup.",
    },
  ];
  const required = steps.slice(0, 4);
  const complete = required.filter(step => step.status === "Done").length;
  const next = steps.find((step) => step.status === "To do" || step.status === "Unavailable" || step.status === "Needs attention");

  return <section className="panel stack" aria-labelledby="stylist-setup-title">
    <h2 id="stylist-setup-title">Setup checklist</h2>
    <label className="small muted" htmlFor="setup-progress">{complete} of {required.length} setup steps complete</label>
    <progress id="setup-progress" max={required.length} value={complete} />
    <Link href="/pro/booking-page">Preview booking page</Link>
    {next && <div className="stack">
      <Link className="button" href={next.href}>Continue setup</Link>
      <p className="muted small">Next up · {next.label}</p>
    </div>}
    <ul className="unlisted stack">
      {steps.map((step) => <li key={step.label} className="booking-summary">
        <h3>{step.label} <span className="status">{step.status}</span></h3>
        <p>{step.status === "Unavailable" ? "We couldn’t check this step. Open it to try again." : step.description}</p>
        <Link href={step.href}>{step.action}</Link>
      </li>)}
    </ul>
  </section>;
}
