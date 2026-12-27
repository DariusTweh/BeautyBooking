import type { Metadata } from "next";
import Form from "next/form";
import { Search } from "lucide-react";
import { Button } from "@/components/aveeya/Button";
import { CtaSection } from "@/components/aveeya/CtaSection";
import { CustomerPage } from "@/components/aveeya/CustomerPage";
import { DoctorCard } from "@/components/aveeya/DoctorCard";
import { PageHero } from "@/components/aveeya/PageHero";
import { Container, Section, SectionHeader } from "@/components/aveeya/Section";
import { discoverProfessionals, findByName, publicServices } from "@/lib/directory";
import { editorialPhotos } from "@/lib/editorial-photography";

export const metadata: Metadata = { title: "Find beauty professionals" };
type Query = { name?: string; service?: string; location?: string };
const text = (value: unknown) => typeof value === "string" ? value.trim().slice(0, 100) : "";

export default async function Find({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  const [name, service, location] = [text(query.name), text(query.service), text(query.location)];
  const [directory, exact] = await Promise.all([
    discoverProfessionals(name, service, location),
    name ? findByName(name) : [],
  ]);
  const alreadyListed = new Set(directory.map(profile => profile.slug));
  const direct = await Promise.all(exact.filter(profile => !alreadyListed.has(profile.slug)).map(async profile => {
    if (location && !`${profile.city} ${profile.region}`.toLowerCase().includes(location.toLowerCase())) return null;
    if (service && !(await publicServices(profile.slug)).some(item =>
      `${item.name} ${item.description}`.toLowerCase().includes(service.toLowerCase()),
    )) return null;
    return profile;
  }));
  const profiles = [...direct.filter(profile => profile !== null), ...directory];
  const searches = [["name", "Professional or business name", name], ["service", "Service", service], ["location", "City or region", location]];

  return <CustomerPage>
    <PageHero crumbs={[{ label: "Home", href: "/" }, { label: "Professionals" }]}
      title="Find your professional"
      description="Explore independent beauty professionals. Search by name, service, or location to find your next appointment." />
    <section className="pb-[72px] md:pb-24 lg:pb-[120px]">
      <Container className="flex flex-col gap-6 md:gap-8">
        <Form action="/find" className="grid gap-3 border-b border-line pb-5 md:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_auto]">
          {searches.map(([key, label, value]) => <label key={key} className="flex min-w-0 items-center gap-2 rounded-full border border-line px-4 py-2.5">
            <span className="sr-only">{label}</span>
            {key === "name" && <Search size={15} className="shrink-0 text-ink-2" />}
            <input type="search" name={key} defaultValue={value} maxLength={100} placeholder={label} className="w-full bg-transparent text-sm" />
          </label>)}
          <Button submit>Search</Button>
        </Form>
        {profiles.length ? <div className="grid grid-cols-2 gap-x-4 gap-y-10 lg:grid-cols-4">
          {profiles.map((profile, index) => <DoctorCard key={profile.slug} doctor={profile} index={index} />)}
        </div> : <div className="flex flex-col gap-3 py-12 text-center text-ink-2">
          {(name || service || location) && <h2 className="text-xl text-ink">No matching profiles</h2>}
          <p role="status">{name || service || location ? "Try changing your filters or entering the full name."
            : "Know who you want to book? Enter their full name above."}</p>
        </div>}
      </Container>
    </section>
    <Section tone="subtle">
      <SectionHeader label="For professionals" title="Give clients a place to book." description="Share your services and manage your appointment requests from one workspace."
        aside={<Button href="/for-professionals" type="secondary">Join Favored</Button>} />
    </Section>
    <CtaSection image={editorialPhotos.braider} />
  </CustomerPage>;
}
