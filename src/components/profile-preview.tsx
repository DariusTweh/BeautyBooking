import Link from "next/link";
import { duration, money } from "@/lib/format";
import styles from "./customer-booking.module.css";

type Profile = { name: string; professional_name: string; city: string; region: string; bio: string; slug: string; is_demo: boolean };
type Service = { id: string; name: string; duration_minutes: number; description: string; labor_cents: number; materials_cents: number };

export function ProfilePreview({ profile, services, salonAddress, owner }: {
  profile: Profile; services: Service[]; salonAddress?: string | null; owner?: boolean;
}) {
  const Title = owner ? "h2" : "h1";
  const MenuTitle = owner ? "h3" : "h2";
  const ServiceTitle = owner ? "strong" : "h3";
  return <>
    <section className={owner ? "profile-banner" : styles.publicHero}>
      {profile.is_demo && <p className="eyebrow">Fictional demo</p>}
      <Title>{profile.name}</Title>
      <p className="profile-byline">{profile.professional_name} · {profile.city}, {profile.region}</p>
      {salonAddress && <p className="profile-byline">{salonAddress}</p>}
      {profile.bio && <p className={`profile-bio ${styles.bio}`}>{profile.bio}</p>}
      {!owner && <Link className="button" href={`/book/${profile.slug}`}>Open booking page <span aria-hidden="true">↗</span></Link>}
    </section>
    <section className="stack" aria-labelledby="services-title">
      <MenuTitle id="services-title">Service menu</MenuTitle>
      {!services.length && <p className="panel muted">No services are listed yet.</p>}
      {!!services.length && <ul className="unlisted stack">
        {services.map(service => <li className={`panel result service-card ${owner ? "" : styles.menuCard}`} key={service.id}>
          <div><ServiceTitle>{service.name}</ServiceTitle><p className="muted">{duration(service.duration_minutes)}</p>
            {service.description && <p>{service.description}</p>}</div>
          <div className={`service-price ${styles.serviceAction}`}><strong>{money(service.labor_cents + service.materials_cents)}</strong>
            <small className="muted">{money(service.labor_cents)} labor · {money(service.materials_cents)} materials</small>
            {!owner && <Link className="button secondary" href={`/book/${profile.slug}?service=${service.id}`} aria-label={`Book this style · ${service.name}`}>Book this style</Link>}</div>
        </li>)}
      </ul>}
    </section>
    {!owner && !!services.length && <div className={styles.profileAction}><Link className="button" href={`/book/${profile.slug}`}>Choose a style</Link></div>}
  </>;
}
