import type { Metadata } from "next";
import Link from "next/link";
import { publicProfile } from "@/lib/directory";

export const metadata: Metadata = { title: "Booking page", robots: { index: false } };

export default async function BookingEntry({ params }: { params: Promise<{ slug: string }> }) {
  const profile = await publicProfile((await params).slug);
  return (
    <div className="wrap narrow page-space stack">
      <Link className="back-link" href={`/p/${profile.slug}`}>← Back to profile</Link>
      <section className="profile-banner">
        {profile.is_demo && <p className="eyebrow">Fictional demo</p>}
        <h1>Booking with {profile.professional_name}</h1>
        <p className="profile-byline">{profile.name} · {profile.city}, {profile.region}</p>
      </section>
      <section className="panel stack">
        <h2>Online scheduling is coming later.</h2>
        <p>In the meantime you can view the professional’s service menu and pricing.</p>
        <Link className="button secondary" href={`/p/${profile.slug}#services-title`}>View services</Link>
      </section>
    </div>
  );
}
