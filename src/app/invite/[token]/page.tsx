import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { continueAfterSignIn } from "@/app/auth/actions";
import { RedeemInviteForm } from "@/components/booking-forms";
import { inviteToken } from "@/lib/booking-validation";
import { getIdentity } from "@/lib/session";

export const metadata: Metadata = { title: "Booking invitation", robots: { index: false, follow: false } };

export default async function Invitation({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!inviteToken.safeParse(token).success) notFound();
  const { userId } = await getIdentity();

  return <div className="wrap narrow page-space">
    <section className="panel stack">
      <h1>Booking invitation</h1>
      <p>Opening an active invitation links it to your account so you can send a private booking request.</p>
      {userId ? <RedeemInviteForm token={token} /> :
        <form action={continueAfterSignIn.bind(null, `/invite/${token}`)}>
          <button className="button">Sign in to open invitation</button>
        </form>}
    </section>
  </div>;
}
