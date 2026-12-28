import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { continueAfterSignIn } from "@/app/auth/actions";
import { PageHeading } from "@/components/favored/ui";
import { GroupRequestForm } from "@/components/group-request-form";
import { occasionLabels, occasions, readGroup } from "@/lib/group-booking";
import { emptyGroupRequest, groupRequestDraft } from "@/lib/group-request-draft";
import { publicProfile } from "@/lib/directory";
import { getIdentity } from "@/lib/session";
import { rowId, slug as validSlug } from "@/lib/validation";

export const metadata = { title: "Request a group booking", robots: { index: false } };

export default async function NewGroup({ params,searchParams }: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ private?: string; new?: string }>;
}) {
  const { slug } = await params;
  const options = await searchParams;
  const privateLink = options.private === "1";
  if (!validSlug.safeParse(slug).success) notFound();
  const { client, userId } = await getIdentity();
  const back = privateLink ? `/book/private/${slug}` : `/book/${slug}`;
  if (!userId) {
    if (privateLink) notFound();
    const profile = await publicProfile(slug);
    return <section className="fv-stack">
      <PageHeading title={`Group booking with ${profile.name}`} back={{ href: back, label: "Booking page" }} />
      <form action={continueAfterSignIn.bind(null,`/groups/new/${slug}`)}><button className="fv-action">Sign in to request a group</button></form>
    </section>;
  }
  const [menu, { data }] = await Promise.all([readGroup("menu",slug,privateLink),
    client.rpc("group_read_request_draft", { profile_slug:slug, private_link:privateLink })]);
  const stored = data && typeof data === "object" && !Array.isArray(data) ? data : null;
  const existing = stored && typeof stored.id === "string" && rowId.safeParse(stored.id).success && typeof stored.revision === "number" ? stored : null;
  const submitted = typeof existing?.submitted === "string" ? existing.submitted : null;
  const displayDraft = existing && !submitted ? existing : null;
  const draft = groupRequestDraft.safeParse(displayDraft?.payload).data ?? emptyGroupRequest;
  const newPath = `/groups/new/${slug}?new=1${privateLink ? "&private=1" : ""}`;
  return <section className="fv-stack">
    <PageHeading title={`Group booking with ${menu.name}`} back={{ href: back, label: "Booking page" }}
      description={`Start with your preferred time in ${menu.timezone.replaceAll("_"," ")}. Participants can choose services later.`} />
    {submitted && options.new !== "1" ? <div className="fv-card fv-stack">
      <Link className="fv-action fv-action--secondary" href={`/groups/${submitted}`}>Open submitted request</Link>
      <Link className="fv-action" href={newPath}>Start a new request</Link>
    </div> : menu.services.length > 0 ? <GroupRequestForm slug={slug} privateLink={privateLink}
      operation={String(displayDraft?.id ?? randomUUID())} revision={Number(displayDraft?.revision ?? 0)} draft={draft} services={menu.services} occasions={occasions.map(value=>({value,label:occasionLabels[value]}))} />
      : <p>This stylist has no services available to request.</p>}
  </section>;
}
