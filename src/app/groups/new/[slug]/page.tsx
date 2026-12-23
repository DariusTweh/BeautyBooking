import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { continueAfterSignIn } from "@/app/auth/actions";
import { GroupActionForm, GroupRosterFields, GroupStartFields } from "@/components/group-forms";
import { occasionLabels, occasions, readGroup } from "@/lib/group-booking";
import { publicProfile } from "@/lib/directory";
import { getIdentity } from "@/lib/session";
import { slug as validSlug } from "@/lib/validation";

export const metadata = { title:"Request a group booking",robots:{index:false} };

export default async function NewGroup({ params,searchParams }: {params:Promise<{slug:string}>;searchParams:Promise<{private?:string}>}) {
  const { slug }=await params;
  const privateLink=(await searchParams).private==="1";
  if (!validSlug.safeParse(slug).success) notFound();
  const {userId}=await getIdentity();
  const back=privateLink ? `/book/private/${slug}` : `/book/${slug}`;
  if (!userId) {
    if (privateLink) notFound();
    const profile=await publicProfile(slug);
    return <div className="wrap narrow page-space stack">
      <Link href={back}>← Booking page</Link>
      <h1>Group booking with {profile.name}</h1>
      <p>Sign in to send a group request as the organizer.</p>
      <form action={continueAfterSignIn.bind(null,`/groups/new/${slug}`)}><button className="button">Sign in to request a group</button></form>
    </div>;
  }
  const menu=await readGroup("menu",slug,privateLink);
  return <div className="wrap narrow page-space stack">
    <Link href={back}>← Booking page</Link>
    <h1>Group booking with {menu.name}</h1>
    <p>Choose a service for each guest. One stylist serves the group in sequence. Times are in {menu.timezone.replaceAll("_"," ")}.</p>
    {menu.services.length ? <GroupActionForm command="create" target={slug} operation={randomUUID()} label="Send group request">
      <input type="hidden" name="private" value={String(privateLink)}/>
      <label className="field">Event name <input name="title" maxLength={100} required/></label>
      <label className="field">Occasion <select name="occasion">{occasions.map(occasion=><option key={occasion} value={occasion}>{occasionLabels[occasion]}</option>)}</select></label>
      <GroupStartFields includeReady />
      <label className="field">Venue or area (optional) <input name="location" maxLength={120}/></label>
      <GroupRosterFields services={menu.services} guests={[]} minimum={2}/>
    </GroupActionForm> : <p>There are no services to request yet.</p>}
  </div>;
}
