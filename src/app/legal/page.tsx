import Link from "next/link";
import { CustomerPage } from "@/components/aveeya/CustomerPage";
import { PageHero } from "@/components/aveeya/PageHero";
import { Section } from "@/components/aveeya/Section";
import { effectiveDate, legalHref } from "@/lib/legal";
import { publicClient } from "@/lib/supabase";
import { policyObject } from "@/lib/stylist-policy";
import { readLegal } from "@/lib/legal-server";

export const metadata = { title: "Legal Center" };

export default async function LegalCenter() {
  const [documents, contactResult] = await Promise.all([
    readLegal(), Promise.resolve().then(() => publicClient().rpc("favored_v1_legal_contact", {})).catch(() => null),
  ]);
  const contact = policyObject(contactResult?.data ?? undefined);
  const current = documents?.filter(document => document.current) ?? [];
  const archived = documents?.filter(document => !document.current) ?? [];
  const contacts = [
    { label: "Legal inquiries", address: contact.legal_email },
    { label: "Privacy requests", address: contact.privacy_email },
  ];
  return <CustomerPage animate={false} className="[&_.text-ink-3]:text-ink-2">
    <PageHero crumbs={[{ label: "Home", href: "/" }, { label: "Legal Center" }]} title="Legal Center"
      description="Find Favored’s agreements and policies, including earlier versions." />
    <Section tone="subtle">
      <div className="mx-auto grid max-w-4xl gap-10">
        <section aria-labelledby="current-agreements">
          <h2 id="current-agreements" className="mb-4 text-2xl">Current agreements</h2>
          {!documents ? <p role="status">Agreements are temporarily unavailable.</p>
            : current.length ? <ul className="divide-y divide-line rounded-xl border border-line bg-canvas">
              {current.map(document => <li className="space-y-2 p-5" key={document.id}>
                <h3 className="text-lg font-medium"><Link className="underline underline-offset-4" href={legalHref(document)}>{document.title}</Link></h3>
                <p>{document.summary}</p>
                <p className="text-sm text-ink-2">Version {document.version} · Effective {effectiveDate(document.effective_at)}</p>
              </li>)}
            </ul> : <p>There are no published agreements yet.</p>}
        </section>
        {archived.length > 0 && <section aria-labelledby="archived-agreements">
          <h2 id="archived-agreements" className="mb-4 text-2xl">Archived agreements</h2>
          <ul className="space-y-3">
            {archived.map(document => <li key={document.id}><Link className="underline underline-offset-4" href={legalHref(document)}>
              {document.title}, version {document.version}
            </Link> · Effective {effectiveDate(document.effective_at)}</li>)}
          </ul>
        </section>}
        <section aria-labelledby="legal-contact">
          <h2 id="legal-contact" className="mb-4 text-2xl">Contact</h2>
          <dl className="space-y-3">
            {contacts.map(({ label, address }) => <div key={label}><dt className="font-medium">{label}</dt>
              <dd>{typeof address === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)
                ? <a className="break-all underline underline-offset-4" href={`mailto:${address}`}>{address}</a>
                : <Link className="underline underline-offset-4" href="/help#booking-help">Favored Help</Link>}</dd></div>)}
          </dl>
        </section>
      </div>
    </Section>
  </CustomerPage>;
}
