import { notFound } from "next/navigation";
import { Button } from "@/components/aveeya/Button";
import { CtaSection } from "@/components/aveeya/CtaSection";
import { CustomerPage } from "@/components/aveeya/CustomerPage";
import { PageHero } from "@/components/aveeya/PageHero";
import { Container } from "@/components/aveeya/Section";
import { TreatmentCard } from "@/components/aveeya/TreatmentCard";
import { categories, categoryForService } from "@/lib/beauty-catalog";
import { discoverProfessionals, publicServices } from "@/lib/directory";
import { duration, money } from "@/lib/format";

export default async function ServiceCategory({ params }: { params: Promise<{ category: string }> }) {
  const { category: slug } = await params;
  const category = categories.find(item => item.slug === slug);
  if (!category) notFound();
  const profiles = await discoverProfessionals();
  const entries = (await Promise.all(profiles.map(async profile => {
    const services = await publicServices(profile.slug);
    return services.filter(service => categoryForService(service.name, service.description)?.slug === slug)
      .map(service => ({ profile, service }));
  }))).flat();

  return <CustomerPage>
    <PageHero crumbs={[{ label: "Home", href: "/" }, { label: "Services", href: "/services" }, { label: category.name }]}
      title={category.name} description={category.description} />
    <section className="pb-[72px] md:pb-24 lg:pb-[120px]">
      <Container>
        {entries.length ? <div className="grid gap-x-4 gap-y-8 md:grid-cols-2 md:gap-y-12 lg:grid-cols-3">
          {entries.map(({ profile, service }, index) => <TreatmentCard key={service.id} index={index} treatment={{
            href: `/p/${profile.slug}/services/${service.id}`, name: service.name, category: profile.name,
            duration: duration(service.duration_minutes), price: money(service.labor_cents + service.materials_cents), image: category.image,
          }} />)}
        </div> : <div className="flex flex-col items-start gap-4">
          <p className="text-ink-2">There are no listings in this category yet. If you know your professional, search for them by name.</p>
          <Button href="/find" type="secondary">Find a professional</Button>
        </div>}
      </Container>
    </section>
    <CtaSection />
  </CustomerPage>;
}
