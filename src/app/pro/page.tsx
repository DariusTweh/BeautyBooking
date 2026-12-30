import type { Metadata } from "next";
import Link from "next/link";
import { StylistChecklist } from "@/components/stylist-checklist";
import { getOwnBusiness } from "@/lib/session";

export const metadata: Metadata = { title: "Professional workspace" };

export default async function Pro() {
  const business = await getOwnBusiness();
  const publicLink = business?.status === "published" && business.visibility !== "invite_only";

  return (
    <>
      <div>
        <p className="eyebrow">Professional mode</p>
        <h1>{business?.name ?? "Your pro workspace"}</h1>
        {business && <p className="muted">{business.professional_name} · {business.city}, {business.region}</p>}
      </div>
      {business && business.status !== "suspended" && <StylistChecklist business={business} />}
      <section className="panel stack">
        <h2>{business ? "Booking profile" : "Create your booking profile"}</h2>
        {business ? (
          <>
            <p>Status <strong className="status">{business.status}</strong></p>
            <div className="actions">
              <Link href="/pro/settings" className="button secondary">Profile settings</Link>
              {publicLink && <Link href={`/p/${business.slug}`} className="button secondary">View public profile ↗</Link>}
            </div>
            {publicLink && <p className="muted small">Shareable booking path <Link href={`/book/${business.slug}`}>{`/book/${business.slug}`}</Link></p>}
          </>
        ) : (
          <>
            <p>Start with what you offer and where you work. Your profile starts as a private draft.</p>
            <div className="actions">
              <Link href="/pro/setup" className="button">Start stylist setup</Link>
              <Link href="/pro/settings" className="button secondary">Set up profile</Link>
            </div>
          </>
        )}
      </section>
      {business && <section className="panel stack"><h2>Today’s agenda</h2>
        <p>Review appointment requests, confirmed times and your availability.</p>
        <div className="actions">
          <Link href="/pro/calendar" className="button secondary">Open calendar</Link>
          {process.env.STRIPE_SANDBOX_ENABLED === "true" && <Link href="/pro/earnings" className="button secondary">Sandbox earnings</Link>}
        </div>
      </section>}
      {business && <section className="panel stack"><h2>Service menu</h2><p>Add the services, durations and prices customers will see on your profile.</p>
        <Link href="/pro/services" className="button secondary">Manage services</Link>
      </section>}
      {business && <section className="panel stack"><h2>Trust and payments</h2>
        <Link href="/pro/trust" className="button secondary">View checks and payment readiness</Link>
      </section>}
    </>
  );
}
