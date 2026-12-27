import type { Metadata } from "next";
import { ShareBooking } from "@/components/favored/share-booking";
import { AveeyaAction, EmptyState, PageHeading, SectionHeading } from "@/components/favored/ui";
import { bookingPreview } from "@/components/favored/workspace-shell";
import { getOwnBusiness } from "@/lib/session";

export const metadata: Metadata = { title: "My Booking Page", robots: { index: false } };

export default async function MyBookingPage() {
  const business = await getOwnBusiness();
  const previewHref = bookingPreview(business);
  return <>
    <PageHeading title="My Booking Page" description="Review booking access and preview what your clients can see."
      actions={business && <AveeyaAction href="/pro/settings" variant="secondary">Edit business details</AveeyaAction>} />
    {!business ? <EmptyState action={<AveeyaAction href="/pro/setup" variant="secondary">Start stylist setup</AveeyaAction>}>
      Create your booking profile to preview it here.
    </EmptyState> : <section className="fv-card fv-stack">
      <SectionHeading title="Booking access" />
      <p><strong>{business.name}</strong> <span className="fv-status">{business.status}</span></p>
      <div className="fv-actions">
        {business.status === "published" && (business.visibility === "invite_only" ?
          <AveeyaAction href="/pro/invites">Manage private invitations</AveeyaAction> :
          <><ShareBooking path={`/book/${business.slug}`} /><AveeyaAction href={`/p/${business.slug}`} variant="secondary">View public profile</AveeyaAction></>)}
        {business.status === "draft" && <AveeyaAction href="/pro/settings#publication">Review publication</AveeyaAction>}
        {previewHref && <AveeyaAction href={previewHref} variant="secondary">Preview booking page</AveeyaAction>}
        <AveeyaAction href="/pro/services" variant="link">Edit service menu</AveeyaAction>
      </div>
    </section>}
  </>;
}
