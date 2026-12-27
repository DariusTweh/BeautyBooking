import Image from "next/image";
import { Button } from "@/components/aveeya/Button";
import { CtaSection } from "@/components/aveeya/CtaSection";
import { CustomerPage } from "@/components/aveeya/CustomerPage";
import { DoctorCard } from "@/components/aveeya/DoctorCard";
import { Hero } from "@/components/aveeya/Hero";
import { FavoredRewardsSection, PolicyReminderSection } from "@/components/aveeya/LaunchBookingBenefits";
import { MarketingFacts, MarketingFaq } from "@/components/aveeya/MarketingDetails";
import { Method } from "@/components/aveeya/Method";
import { RevealImage } from "@/components/aveeya/Reveal";
import { Section, SectionHeader } from "@/components/aveeya/Section";
import { ServiceCategories } from "@/components/aveeya/ServiceCategories";
import { bookingFeeExplanation } from "@/lib/booking-payment-copy";
import { discoverProfessionals } from "@/lib/directory";
import { editorialPhotos } from "@/lib/editorial-photography";
import { homeFaq, individualBookingFee, marketingMetadata } from "@/lib/public-marketing";

export const metadata = marketingMetadata(
  "Favored | Beauty, Booked with Confidence",
  "Book independent beauty professionals with clear prices and deposit terms. Bring your own clients to Favored with $0 mandatory monthly subscription and 0% direct-client commission.",
  editorialPhotos.heroBraids,
);

export const dynamic = "force-dynamic";

export default async function Home() {
  const professionals = (await discoverProfessionals()).slice(0, 4);
  return <CustomerPage>
    <Hero />
    <Section className="py-14 md:py-20 lg:py-24">
      <div className="grid gap-8 md:grid-cols-2 md:gap-0">
        <article className="flex flex-col items-start gap-4 border-y border-line py-7 md:pr-10 lg:pr-20">
          <p className="type-overline text-accent">For clients</p>
          <h2 className="type-statement">Find your next professional. Book with confidence.</h2>
          <p className="max-w-[48ch] leading-7 text-ink-2">See what the service costs, how much is due now, and what happens if plans change. Your appointment, agreement and payment record stay together in your account.</p>
          <Button href="/find" type="link" className="min-h-11">Find a professional</Button>
        </article>
        <article className="flex flex-col items-start gap-4 border-y border-line py-7 md:border-l md:pl-10 lg:pl-20">
          <p className="type-overline text-accent">For professionals</p>
          <h2 className="type-statement">Your business. Your clients. Your earnings.</h2>
          <p className="max-w-[48ch] leading-7 text-ink-2">Bring your clients and pay 0% Favored commission on direct and repeat bookings. Share one link for your menu, availability and deposits, with no mandatory monthly subscription.</p>
          <Button href="/for-professionals" type="link" className="min-h-11">See why stylists switch</Button>
        </article>
      </div>
    </Section>
    <Section tone="subtle" className="py-14 md:py-20 lg:py-24">
      <div className="grid gap-7 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-16">
        <div className="flex flex-col items-start gap-4">
          <SectionHeader label="Trust and protection" title="Book the look. Protect your deposit." />
          <p className="max-w-[48ch] leading-7 text-ink-2">Favored connects your deposit to an appointment, the terms you agreed to, and a payment record you can find again.</p>
          <Button href="/trust-and-protection" type="link" className="min-h-11">See what Favored documents</Button>
        </div>
        <MarketingFacts facts={[
          ["Know what you’re agreeing to", "Review the service price, deposit and booking terms before you accept or pay."],
          ["Pay through Stripe Checkout", "When a deposit is required, use the checkout linked to your appointment and return to check its payment status."],
          ["Keep a shared record", "Return to the agreement, confirmed status and payment breakdown from your account."],
          ["Know what the " + individualBookingFee + " booking fee supports", bookingFeeExplanation + " Open the appointment for available changes or to report an issue."],
        ]} />
      </div>
    </Section>
    <Method />
    <PolicyReminderSection />
    <Section tone="subtle" className="py-14 md:py-20 lg:py-24">
      <div className="flex flex-col gap-7 md:gap-10">
        <SectionHeader label="Explore services" title="Find a service that fits."
          description="Browse braids, textured hair and other beauty services. Listings depend on which professionals are available."
          aside={<Button type="secondary" href="/services">View all services</Button>} />
        <ServiceCategories />
      </div>
    </Section>
    {professionals.length > 0 && <Section className="py-14 md:py-20 lg:py-24">
      <div className="flex flex-col gap-6 md:gap-10">
        <SectionHeader title="Explore independent professionals."
          aside={<Button href="/find" type="secondary">Find a professional</Button>} />
        <div className="-mx-5 flex snap-x gap-3 overflow-x-auto px-5 pb-2 md:mx-0 md:grid md:grid-cols-2 md:gap-x-4 md:gap-y-8 md:overflow-visible md:px-0 lg:grid-cols-4">
          {professionals.map((professional, index) => <DoctorCard key={professional.slug} doctor={professional}
            className="w-[240px] shrink-0 snap-start md:w-auto" index={index} />)}
        </div>
      </div>
    </Section>}
    <Section className="py-14 md:py-20 lg:py-24">
      <div className="grid gap-7 lg:grid-cols-2 lg:items-center lg:gap-16">
        <div className="flex flex-col items-start gap-5">
          <SectionHeader label="For professionals" title="Grow your business. Keep your earnings."
            description="Manage appointments, accept deposits and give your clients one place to book, with no mandatory monthly subscription." />
          <MarketingFacts facts={[
            ["$0 monthly subscription", "No mandatory subscription to keep your workspace."],
            ["0% direct and repeat commission", "Applicable payment processing costs are separate."],
            ["One booking workspace", "Set prices and availability, review requests and track deposits."],
          ]} />
          <Button href="/for-professionals">Start with Favored</Button>
        </div>
        <div className="relative aspect-[3/2] overflow-hidden rounded-sm">
          <RevealImage className="absolute inset-0">
            <Image src={editorialPhotos.professional.src} alt={editorialPhotos.professional.alt} fill
              sizes="(min-width: 1440px) 608px, (min-width: 1024px) 44vw, (min-width: 768px) calc(100vw - 64px), calc(100vw - 40px)"
              className="photo-grade object-cover" style={{ objectPosition: editorialPhotos.professional.position }} />
          </RevealImage>
        </div>
      </div>
    </Section>
    <Section tone="subtle" className="py-14 md:py-20 lg:py-24">
      <div className="grid gap-6 lg:grid-cols-2 lg:gap-16">
        <div className="flex flex-col items-start gap-4">
          <SectionHeader title="Know what it costs." label="Pricing" />
          <Button href="/pricing" type="link" className="min-h-11">See full pricing</Button>
        </div>
        <MarketingFacts facts={[
          [individualBookingFee + " per individual booking", "The customer pays a flat fee, separate from the professional’s service price."],
          ["$0 mandatory monthly subscription", "Professionals pay 0% Favored commission on their own clients and repeat clients. Applicable processing costs still apply."],
        ]} />
      </div>
    </Section>
    <FavoredRewardsSection />
    <Section className="py-14 md:py-20 lg:py-24">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,0.7fr)_minmax(0,1.3fr)] lg:gap-16">
        <SectionHeader title="Before you book or switch." label="Common questions" />
        <MarketingFaq entries={homeFaq} />
      </div>
    </Section>
    <CtaSection title="A better way to book." description="Find a professional for your next appointment, or bring your own clients to Favored."
      secondaryAction={{ href: "/for-professionals", label: "Explore Favored for professionals" }} />
  </CustomerPage>;
}
