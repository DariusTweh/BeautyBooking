import type { Metadata } from "next";
import { CtaSection } from "@/components/aveeya/CtaSection";
import { CustomerPage } from "@/components/aveeya/CustomerPage";
import { PageHero } from "@/components/aveeya/PageHero";
import { Container } from "@/components/aveeya/Section";
import { ServiceCategories } from "@/components/aveeya/ServiceCategories";

export const metadata: Metadata = { title: "Beauty services" };

export default function Services() {
  return <CustomerPage>
    <PageHero crumbs={[{ label: "Home", href: "/" }, { label: "Services" }]} title="Beauty services"
      description="Browse beauty service categories. Check each category for available listings, or find your professional by name." />
    <section className="pb-[72px] md:pb-24 lg:pb-[120px]">
      <Container className="flex flex-col gap-6 md:gap-8">
        <ServiceCategories />
      </Container>
    </section>
    <CtaSection />
  </CustomerPage>;
}
