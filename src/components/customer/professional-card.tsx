// Adapted from the licensed Aveeya DoctorCard name, role and link grouping.
import Link from "next/link";
import { money } from "@/lib/format";
import styles from "./customer.module.css";

export function ProfessionalCard({ profile, prices }: {
  profile: { name: string; professional_name: string; slug: string; city: string; region: string; is_demo: boolean };
  prices?: { min: number; max: number };
}) {
  const href = `/p/${profile.slug}`;
  return <li className={styles.directoryCard}>
    {profile.is_demo && <p className="eyebrow">Fictional demo</p>}
    <h3><Link href={href}>{profile.name}</Link></h3>
    <p className="muted">{profile.professional_name} · {profile.city}, {profile.region}</p>
    {prices && <p>{money(prices.min)}{prices.min !== prices.max && `–${money(prices.max)}`} listed service {prices.min === prices.max ? "price" : "prices"}</p>}
    <Link className="button secondary" href={href} aria-label={`View profile for ${profile.name} in ${profile.city}`}>View profile <span aria-hidden="true">↗</span></Link>
  </li>;
}
