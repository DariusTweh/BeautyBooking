import type { Metadata } from "next";
import Link from "next/link";
import { DeleteServiceForm, NewServiceForm, ServiceForm } from "@/components/pro-forms";
import { duration, money } from "@/lib/format";
import { getOwnBusiness, requireIdentity } from "@/lib/session";

export const metadata: Metadata = { title: "Manage services" };

export default async function Services() {
  const { client } = await requireIdentity();
  const business = await getOwnBusiness();

  if (!business) return (
    <>
      <h1>Services</h1>
      <div className="panel stack"><p>Create a business profile to add your service menu.</p><Link className="button" href="/pro/settings">Set up profile</Link></div>
    </>
  );

  const { data, error } = await client.from("services").select("*").eq("business_id", business.id).order("created_at");
  if (error) throw new Error("Couldn't load your services.");
  return (
    <>
      <div><h1>Services</h1><p className="muted">Only active services appear on a public profile.</p></div>
      <section className="stack" aria-labelledby="your-services">
        <h2 id="your-services">Your menu</h2>
        {!data.length && <p className="muted">Your service menu is empty.</p>}
        {data.map((service) => (
          <article className="panel stack" key={service.id} aria-label={service.name}>
            <div>
              <h3>{service.name}</h3>
              <p className="muted">{duration(service.duration_minutes)} · {money(service.labor_cents + service.materials_cents)} · {service.active ? "Active" : "Inactive"}</p>
            </div>
            <details>
              <summary>Edit service</summary>
              <div className="details-body"><ServiceForm service={service} /></div>
            </details>
            <DeleteServiceForm service={service} />
          </article>
        ))}
      </section>
      <section className="panel stack"><h2>Add a service</h2><NewServiceForm specialty={business.specialty} /></section>
      <Link href="/pro/calendar/availability" className="button secondary">Continue to availability</Link>
    </>
  );
}
