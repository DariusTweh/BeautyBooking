import Image from "next/image";
import { Button } from "@/components/aveeya/Button";
import { CtaSection } from "@/components/aveeya/CtaSection";
import { CustomerPage } from "@/components/aveeya/CustomerPage";
import { PolicyReminderSection } from "@/components/aveeya/LaunchBookingBenefits";
import { MarketingFacts, MarketingFaq } from "@/components/aveeya/MarketingDetails";
import { Breadcrumb } from "@/components/aveeya/PageHero";
import { Container, Section, SectionHeader } from "@/components/aveeya/Section";
import { SubscriptionCalculator } from "@/components/aveeya/SubscriptionCalculator";
import { editorialPhotos } from "@/lib/editorial-photography";
import { individualBookingFee, marketingMetadata, professionalFaq, stylistSignIn, stylistSignUp } from "@/lib/public-marketing";

export const metadata = marketingMetadata(
  "Favored for Professionals | Booking Without Monthly Subscriptions",
  "Manage your beauty business with one booking link, $0 mandatory monthly subscription and 0% commission on direct and repeat customers.",
  editorialPhotos.professional,
);

export default function ForProfessionals() {
  return <CustomerPage>
    <section className="pb-12 pt-7 md:pb-16 md:pt-10 lg:pb-20">
      <Container>
        <Breadcrumb items={[{ label: "Home", href: "/" }, { label: "For professionals" }]} />
        <div className="mt-5 grid items-center gap-7 md:mt-7 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:gap-12">
          <div className="flex flex-col items-start gap-4 md:gap-5">
            <p className="type-overline text-accent">Booking for independent beauty businesses</p>
            <h1 className="type-page">Your talent. Your clients. Your earnings.</h1>
            <p className="max-w-[50ch] leading-7 text-ink-2 md:text-[17px]">Manage appointments and collect deposits without another mandatory monthly subscription. Built for independent beauty professionals, from braiders and textured-hair specialists to hairstylists.</p>
            <dl className="grid w-full grid-cols-2 divide-x divide-line border-y border-line">
              <div className="flex flex-col gap-1 py-3 pr-3">
                <dt className="order-2 text-sm leading-5 text-ink-2">Mandatory monthly subscription</dt>
                <dd className="type-statement">$0</dd>
              </div>
              <div className="flex flex-col gap-1 py-3 pl-3 md:pl-5">
                <dt className="order-2 text-sm leading-5 text-ink-2">Commission on direct and repeat clients</dt>
                <dd className="type-statement">0%</dd>
              </div>
            </dl>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
              <Button href={stylistSignUp}>Start booking for free</Button>
              <Button type="link" href={stylistSignIn} className="min-h-11">Stylist sign in</Button>
            </div>
            <p className="text-sm leading-6 text-ink-2">Customers pay a {individualBookingFee} individual booking fee. Applicable payment processing costs are separate.</p>
          </div>
          <div className="relative aspect-[3/2] overflow-hidden rounded-sm lg:aspect-[5/6]">
            <Image src={editorialPhotos.stylist.src} alt={editorialPhotos.stylist.alt} fill
              sizes="(min-width: 1440px) 554px, (min-width: 1024px) 40vw, (min-width: 768px) calc(100vw - 64px), calc(100vw - 40px)"
              className="photo-grade object-cover" style={{ objectPosition: editorialPhotos.stylist.position }} />
          </div>
        </div>
      </Container>
    </section>
    <Section tone="subtle" className="py-14 md:py-20 lg:py-24">
      <div className="grid gap-6 lg:grid-cols-2 lg:gap-16">
        <div className="flex flex-col gap-4">
          <SectionHeader label="Two-sided booking trust" title="Protect your time and your earnings." />
          <p className="max-w-[48ch] leading-7 text-ink-2">Set expectations before a visit, collect deposits when payments are enabled, and keep a record if either side needs help.</p>
        </div>
        <MarketingFacts facts={[
          ["Monthly software bills", "Keep a booking workspace without a mandatory subscription or commission on the clients you bring."],
          ["Repeating prices in messages", "Publish your service menu, durations and listed prices on one shareable page."],
          ["Tracking times and requests by hand", "Review requests, offer another time and manage confirmed appointments from your workspace."],
          ["Collecting deposits separately", "See required deposits and payment status alongside the booking when payments are enabled."],
          ["Keeping agreements on record", "See which quote and terms the customer accepted, along with the appointment and payment history."],
          ["Preparing for a dispute", "Keep the accepted quote and payment timeline together. If a chargeback occurs, add supporting information to an open case for human review."],
        ]} />
      </div>
    </Section>
    <PolicyReminderSection professional />
    <Section className="py-14 md:py-20 lg:py-24">
      <div className="flex flex-col gap-7 md:gap-10">
        <SectionHeader label="Inside the workspace" title="See what you can manage."
          description="These screens show a Favored demonstration account with sample services." />
        <div className="grid gap-7 md:grid-cols-3 md:gap-4">
          {[
            ["service-menu", "Set your prices", "Edit the services, options, durations and prices customers see.", "Services workspace showing a sample knotless braids service"],
            ["calendar", "Manage your schedule", "Review appointment requests and see confirmed bookings on your calendar.", "Favored calendar showing weekly and daily schedule controls"],
            ["booking-page", "Share your booking page", "Preview your menu before sharing the link with customers.", "Stylist workspace preview of a demonstration booking page"],
          ].map(([file, title, description, alt]) => <figure key={file} className="flex flex-col gap-3">
            <Image src={`/editorial/favored/product/${file}.png`} alt={alt} width={1160} height={720}
              sizes="(min-width: 1440px) 416px, (min-width: 1024px) 30vw, (min-width: 768px) 32vw, calc(100vw - 40px)"
              className="h-auto w-full rounded-sm border border-line" />
            <figcaption>
              <h3 className="text-lg font-medium">{title}</h3>
              <p className="mt-1 text-[15px] leading-6 text-ink-2">{description}</p>
            </figcaption>
          </figure>)}
        </div>
        <p className="max-w-[72ch] text-[15px] leading-6 text-ink-2">The Requests view keeps open quotes together. Once you’re set up for payments, your appointment and Earnings views show deposit, balance and payout status as available.</p>
      </div>
    </Section>
    <Section tone="subtle" className="py-14 md:py-20 lg:py-24">
      <div className="grid gap-6 lg:grid-cols-2 lg:gap-16">
        <div className="flex flex-col items-start gap-4">
          <SectionHeader label="Subscription savings calculator" title="What could you save in a year?"
            description="Enter what you pay each month for your current booking software." />
          <Button href="/pricing" type="link" className="min-h-11">See full pricing</Button>
        </div>
        <SubscriptionCalculator />
      </div>
    </Section>
    <Section className="py-14 md:py-20 lg:py-24">
      <div className="grid items-center gap-6 lg:grid-cols-2 lg:gap-16">
        <div className="flex flex-col items-start gap-4">
          <SectionHeader label="Switch at your own pace" title="Keep your clients. Make booking easier."
            description="Set up your menu and terms, then put your Favored link wherever clients already find you. Share it in your Instagram bio, send it on WhatsApp, or text it to returning clients." />
          <Button href={stylistSignUp}>Create your stylist account</Button>
          <Button href="/help" type="link" className="min-h-11">See setup and booking help</Button>
        </div>
        <div className="relative aspect-[3/2] overflow-hidden rounded-sm">
          <Image src={editorialPhotos.professional.src} alt={editorialPhotos.professional.alt} fill
            sizes="(min-width: 1440px) 608px, (min-width: 1024px) 45vw, (min-width: 768px) calc(100vw - 64px), calc(100vw - 40px)"
            className="photo-grade object-cover" style={{ objectPosition: editorialPhotos.professional.position }} />
        </div>
      </div>
    </Section>
    <Section tone="subtle" className="py-14 md:py-20 lg:py-24">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,0.7fr)_minmax(0,1.3fr)] lg:gap-16">
        <SectionHeader title="Questions before you switch." />
        <MarketingFaq entries={professionalFaq} />
      </div>
    </Section>
    <CtaSection title="Your business deserves a better way to book." description="Set up your menu, add your availability and give clients one place to book."
      href={stylistSignUp} action="Get started with Favored" image={editorialPhotos.braider} />
  </CustomerPage>;
}
