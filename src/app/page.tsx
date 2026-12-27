import Image from "next/image";
import { Button } from "@/components/aveeya/Button";
import { CtaSection } from "@/components/aveeya/CtaSection";
import { CustomerPage } from "@/components/aveeya/CustomerPage";
import { DoctorCard } from "@/components/aveeya/DoctorCard";
import { FaqItem } from "@/components/aveeya/FaqItem";
import { Hero } from "@/components/aveeya/Hero";
import { Method } from "@/components/aveeya/Method";
import { Philosophy } from "@/components/aveeya/Philosophy";
import { RevealImage } from "@/components/aveeya/Reveal";
import { Section, SectionHeader } from "@/components/aveeya/Section";
import { ServiceCategories } from "@/components/aveeya/ServiceCategories";
import { discoverProfessionals } from "@/lib/directory";
import { editorialPhotos } from "@/lib/editorial-photography";

export const dynamic = "force-dynamic";

export default async function Home() {
  const professionals = (await discoverProfessionals()).slice(0, 4);
  return <CustomerPage>
    <Hero />
    <Philosophy />
    <Section tone="subtle">
      <div className="flex flex-col gap-7 md:gap-10 lg:gap-14">
        <SectionHeader number="02" label="Services" title="Find what fits your routine." />
        <ServiceCategories />
        <div className="flex justify-center"><Button type="secondary" href="/services">View all services</Button></div>
      </div>
    </Section>
    <Method />
    <Section className="border-t border-line">
      <div className="flex flex-col gap-7 md:gap-10 lg:gap-14">
        <SectionHeader number="04" label="Professionals" title="Find the right person for your style."
          description="See services, listed prices, and booking details on each professional’s profile." />
        {professionals.length > 0 && <div className="-mx-5 flex snap-x gap-3 overflow-x-auto px-5 pb-2 md:mx-0 md:grid md:grid-cols-2 md:gap-x-4 md:gap-y-8 md:overflow-visible md:px-0 lg:grid-cols-4">
          {professionals.map((professional, index) => <DoctorCard key={professional.slug} doctor={professional}
            className="w-[240px] shrink-0 snap-start md:w-auto" index={index} />)}
        </div>}
        <div><Button type="secondary" href="/find">Explore professionals</Button></div>
      </div>
    </Section>
    <Section tone="subtle">
      <div className="flex flex-col gap-7 md:gap-10 lg:gap-14">
        <SectionHeader label="For professionals" title="Give your clients one place to book."
          description="Publish your service menu, share your booking link and review requests in your workspace."
          aside={<Button href="/for-professionals">Get started</Button>} />
        <div className="relative aspect-[3/2] overflow-hidden rounded-sm md:aspect-[5/2]">
          <RevealImage className="absolute inset-0">
            <Image src={editorialPhotos.professional.src} alt={editorialPhotos.professional.alt} fill
              sizes="(min-width: 1440px) 1280px, (min-width: 1024px) calc(100vw - 160px), (min-width: 768px) calc(100vw - 64px), calc(100vw - 40px)"
              className="photo-grade object-cover" style={{ objectPosition: editorialPhotos.professional.position }} />
          </RevealImage>
        </div>
      </div>
    </Section>
    <Section>
      <div className="flex flex-col gap-6 md:gap-10">
        <SectionHeader label="Questions" title="Before you book." />
        <div>
          <FaqItem question="When is my appointment confirmed?" answer="Check your appointment page after accepting the quote. If a deposit is required, complete checkout to finish confirmation." defaultOpen />
          <FaqItem question="Where do I find the cancellation terms?" answer="Review the terms included in the stylist’s quote and revisit them from your appointment page." last />
        </div>
      </div>
    </Section>
    <CtaSection />
  </CustomerPage>;
}
