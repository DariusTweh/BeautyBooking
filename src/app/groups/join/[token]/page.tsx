import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { continueAfterSignIn } from "@/app/auth/actions";
import { GroupActionForm } from "@/components/group-forms";
import { inviteToken } from "@/lib/booking-validation";
import { getIdentity } from "@/lib/session";

export const metadata = { title:"Private group invitation",robots:{index:false,follow:false} };

export default async function JoinGroup({ params }: {params:Promise<{token:string}>}) {
  const { token }=await params;
  if (!inviteToken.safeParse(token).success) notFound();
  const {userId}=await getIdentity();
  return <div className="wrap narrow page-space stack">
    <h1>Private group invitation</h1>
    <p>Use the confirmed email the organizer invited to see your appointment details.</p>
    {userId ? <GroupActionForm command="join" target={token} operation={randomUUID()} label="Join this group"/>
      : <form action={continueAfterSignIn.bind(null,`/groups/join/${token}`)}><button className="button">Sign in to join</button></form>}
  </div>;
}
