import Link from "next/link";
import { randomUUID } from "node:crypto";
import { publicProfile, publicSalonLocation, publicServices } from "@/lib/directory";
import { duration, money } from "@/lib/format";
import { getIdentity } from "@/lib/session";
import { publicTrust } from "@/lib/trust";
import { PublicTrustPanel, TrustText } from "@/components/trust-panels";
import { TrustForm } from "@/components/trust-form";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const profile = await publicProfile((await params).slug);
  return { title: profile.name, robots: profile.is_demo ? { index: false } : undefined };
}

export default async function Profile({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const profile = await publicProfile(slug);
  const [services, trust, identity, salonAddress] = await Promise.all([publicServices(slug), publicTrust(slug), getIdentity(), publicSalonLocation(slug)]);

  return (
    <div className="wrap narrow page-space stack">
      <Link className="back-link" href="/find">← Find by name</Link>
      <section className="profile-banner">
        {profile.is_demo && <p className="eyebrow">Fictional demo</p>}
        <h1>{profile.name}</h1>
        <p className="profile-byline">{profile.professional_name} · {profile.city}, {profile.region}</p>
        {salonAddress && <p className="profile-byline">{salonAddress}</p>}
        {profile.bio && <p className="profile-bio">{profile.bio}</p>}
        <Link className="button" href={`/book/${profile.slug}`}>Open booking page <span aria-hidden="true">↗</span></Link>
      </section>
      <section className="stack" aria-labelledby="services-title">
        <h2 id="services-title">Service menu</h2>
        {!services.length && <p className="panel muted">No services are listed yet.</p>}
        {!!services.length && (
          <ul className="unlisted stack">
            {services.map((service) => (
              <li className="panel result service-card" key={service.id}>
                <div><h3>{service.name}</h3><p className="muted">{duration(service.duration_minutes)}</p>
                  {service.description && <p>{service.description}</p>}
                </div>
                <div className="service-price"><strong>{money(service.labor_cents + service.materials_cents)}</strong>
                  <small className="muted">{money(service.labor_cents)} labor · {money(service.materials_cents)} materials</small>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <PublicTrustPanel profile={trust} />
      <details className="panel stack"><summary>Report impersonation</summary>
        {identity.userId ? <TrustForm command="impersonation" target={slug} operation={randomUUID()} submit="Send impersonation report">
          <TrustText label="What makes this profile look like impersonation?" />
        </TrustForm> : <Link href="/sign-in">Sign in to report a profile</Link>}
      </details>
    </div>
  );
}
