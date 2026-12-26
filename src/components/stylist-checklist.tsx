import Link from "next/link";
import type { Tables } from "@/lib/database.types";
import { requireIdentity } from "@/lib/session";

type Step = {
  label: string;
  status: "Done" | "To do" | "Optional" | "Unavailable";
  href: string;
  action: string;
  description: string;
};

export async function StylistChecklist({ business }: { business: Tables<"businesses"> }) {
  const { client } = await requireIdentity();
  const [services, hours, policy] = await Promise.all([
    client.from("services").select("id").eq("business_id", business.id).eq("active", true).limit(1),
    client.from("availability_rules").select("id").eq("business_id", business.id).limit(1),
    client.from("booking_settings").select("cancellation_terms").eq("business_id", business.id).maybeSingle(),
  ]);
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
      status: hours.error ? "Unavailable" : hours.data.length ? "Done" : "To do",
      href: "/pro/calendar/availability",
      action: "Set availability",
      description: "Add weekly hours for appointments.",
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
  const next = steps.find((step) => step.status === "To do" || step.status === "Unavailable");

  return <section className="panel stack" aria-labelledby="stylist-setup-title">
    <h2 id="stylist-setup-title">Setup checklist</h2>
    <p className="muted">Your saved setup is here when you return.</p>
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
