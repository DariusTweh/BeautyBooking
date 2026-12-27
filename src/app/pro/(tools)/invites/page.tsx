import type { Metadata } from "next";
import Link from "next/link";
import { InviteForm, RevokeInviteForm } from "@/components/scheduling-forms";
import { bookingTime } from "@/lib/booking-format";
import { getOwnBusiness, requireIdentity } from "@/lib/session";

export const metadata: Metadata = { title: "Booking invitations", robots: { index: false } };

export default async function Invitations() {
  const business = await getOwnBusiness();
  const { client } = await requireIdentity();
  const canInvite = business?.status === "published" && business.visibility === "invite_only";
  const result = business ? await client.from("booking_invites").select("id, expires_at, created_at, redeemed_at, revoked_at")
    .eq("business_id", business.id).order("created_at", { ascending: false }) : null;
  if (result?.error) throw new Error("Couldn't load invitations.");

  return <>
    <Link href="/pro/calendar" className="fv-back-link">← Back to calendar</Link>
    <h1>Booking invitations</h1>
    <section className="fv-card fv-stack">
      <h2>Create a private link</h2>
      {canInvite ? <>
        <p>The first confirmed account to open the link can send one booking request before it expires. Share the link with your intended customer.</p>
        <InviteForm />
      </> : <>
        <p>Publish an invite-only profile to create private booking links.</p>
        <Link className="fv-action fv-action--secondary" href="/pro/settings">Profile settings</Link>
      </>}
    </section>
    <section className="fv-card fv-stack">
      <h2>Issued invitations</h2>
      {!result?.data.length && <p className="fv-muted">No invitations have been issued.</p>}
      {business && result?.data.map((invite) => {
        const expired = Date.parse(invite.expires_at) <= Date.now();
        const label = invite.revoked_at ? "Revoked" : expired ? "Expired" : invite.redeemed_at ? "Linked to a customer" : "Waiting for customer";
        return <div key={invite.id} className="fv-record fv-row">
          <div><strong>{label}</strong><p className="fv-small">Expires {bookingTime(invite.expires_at, business.timezone)}</p></div>
          {!expired && !invite.revoked_at && business.status !== "suspended" && <RevokeInviteForm id={invite.id} />}
        </div>;
      })}
    </section>
  </>;
}
