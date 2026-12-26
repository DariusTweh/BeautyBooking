import type { Metadata } from "next";
import { NameSearch } from "@/components/name-search";
import { findByName, publicServices } from "@/lib/directory";
import { lookup } from "@/lib/validation";
import { Container, PageHero } from "@/components/customer/sections";
import { ProfessionalCard } from "@/components/customer/professional-card";
import styles from "@/components/customer/customer.module.css";

export const metadata: Metadata = { title: "Explore professionals" };
type Query = { name?: string | string[]; service?: string; location?: string };

function filterValue(value: unknown) {
  return typeof value === "string" ? value.trim().slice(0, 60) : "";
}

export default async function Find({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  const parsed = lookup.safeParse(query.name);
  const service = filterValue(query.service);
  const location = filterValue(query.location);
  const results = parsed.success ? await findByName(parsed.data) : [];
  const localMatches = results.filter(profile => `${profile.city} ${profile.region}`.toLowerCase().includes(location.toLowerCase()));
  const matches = await Promise.all(localMatches.map(async profile => {
    const services = await publicServices(profile.slug);
    const matchesService = !service || services.some(item => `${item.name} ${item.description}`.toLowerCase().includes(service.toLowerCase()));
    const allPrices = services.map(item => item.labor_cents + item.materials_cents);
    return { profile, matchesService, prices: allPrices.length ? { min: Math.min(...allPrices), max: Math.max(...allPrices) } : undefined };
  }));
  const visible = matches.filter(match => match.matchesService);

  return <Container className="page-space stack">
    <PageHero title="Find by name" description="Search for an independent beauty professional by their full name or business name. Narrow matching profiles by service or location." />
    <section className="panel stack" aria-label="Search professionals">
      <NameSearch id="find-name" value={typeof query.name === "string" ? query.name.slice(0, 100) : ""} filters={{ service, location }} />
    </section>
    {query.name !== undefined && !parsed.success && <p className="feedback error" role="status">Enter one full name, up to 100 characters.</p>}
    {parsed.success && <section className="stack" aria-labelledby="results-title">
      <h2 id="results-title">{visible.length ? "Matching profiles" : "No matching profiles"}</h2>
      {visible.length ? <ul className={styles.resultsGrid}>
        {visible.map(({ profile, prices }) => <ProfessionalCard key={profile.slug} profile={profile} prices={prices} />)}
      </ul> : <p>Check the full name, try clearing the filters, or ask your professional for their profile link.</p>}
    </section>}
  </Container>;
}
