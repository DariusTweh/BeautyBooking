import { notFound } from "next/navigation";
import { Button } from "@/components/aveeya/Button";
import { CustomerPage } from "@/components/aveeya/CustomerPage";
import { PageHero } from "@/components/aveeya/PageHero";
import { Section } from "@/components/aveeya/Section";
import { effectiveDate, legalHref } from "@/lib/legal";
import { readLegal } from "@/lib/legal-server";

export default async function Agreement({ params }: { params: Promise<{ slug: string; version: string }> }) {
  const { slug, version } = await params;
  const documents = await readLegal();
  const agreement = documents?.find(document => document.slug === slug && document.version === version);
  if (!agreement?.body) notFound();

  return <CustomerPage animate={false} className="[&_.text-ink-3]:text-ink-2">
    <PageHero crumbs={[{ label: "Legal Center", href: "/legal" }, { label: agreement.title }]} title={agreement.title}
      description={agreement.summary} />
    <Section tone="subtle">
      <article className="mx-auto max-w-3xl break-words rounded-xl border border-line bg-canvas p-5 md:p-8">
        <p className="text-sm text-ink-2">{agreement.current ? "Current agreement" : "Archived agreement"} · Version {version} · Effective {effectiveDate(agreement.effective_at)}</p>
        {agreement.operating_entity && <p className="mt-2 text-sm">Operating entity · {agreement.operating_entity}</p>}
        <div className="my-5"><Button href={`${legalHref(agreement)}/download`} type="secondary">Download agreement</Button></div>
        <div className="space-y-4">
          {agreement.body.split(/\n\s*\n/).map((part, index) => part.startsWith("## ")
            ? <h2 key={index} className="pt-4 text-xl font-medium">{part.slice(3)}</h2>
            : <p key={index} className="whitespace-pre-line leading-relaxed">{part}</p>)}
        </div>
      </article>
    </Section>
  </CustomerPage>;
}
