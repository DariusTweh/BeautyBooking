import Link from "next/link";
import type { Metadata } from "next";
import { ProfilePreview } from "@/components/profile-preview";
import { ShareLink } from "@/components/workspace/share-link";
import { WorkspaceHeading, WorkspacePanel } from "@/components/workspace/ui";
import { getOwnBusiness, requireIdentity } from "@/lib/session";

export const metadata: Metadata = { title: "My Booking Page", robots: { index: false } };

export default async function MyBookingPage() {
  const [business, { client }] = await Promise.all([getOwnBusiness(), requireIdentity()]);
  if (!business) return <><WorkspaceHeading title="My Booking Page" /><WorkspacePanel title="Create your booking profile"><Link className="button" href="/pro/setup">Start stylist setup</Link></WorkspacePanel></>;
  const services = await client.from("services")
    .select("id,name,duration_minutes,description,labor_cents,materials_cents")
    .eq("business_id", business.id).eq("active", true).order("created_at");
  if (services.error) throw new Error("Couldn't load the booking preview.");
  const publicPage = business.status === "published" && business.visibility !== "invite_only";
  return <>
    <WorkspaceHeading title="My Booking Page" description="Preview the profile and service menu your clients will see.">
      <Link className="button secondary" href="/pro/settings">Edit business details</Link>
      <Link className="button secondary" href="/pro/services">Edit service menu</Link>
    </WorkspaceHeading>
    <WorkspacePanel title="Booking access">
      <p>Profile status <strong className="status">{business.status}</strong></p>
      {publicPage ? <div className="actions">
        <ShareLink path={`/book/${business.slug}`} /><Link className="button secondary" href={`/p/${business.slug}`}>View public profile ↗</Link>
      </div> : business.status === "published" ? <div className="actions"><Link className="button" href="/pro/invites">Manage private invitations</Link></div>
        : business.status === "draft" ? <Link className="button" href="/pro/settings#publication">Review publication</Link> : null}
    </WorkspacePanel>
    <ProfilePreview profile={business} services={services.data} salonAddress={business.work_location_type === "salon" ? business.public_salon_address : null} owner />
  </>;
}
