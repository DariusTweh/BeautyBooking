import type { Metadata } from "next";
import { Button } from "@/components/aveeya/Button";
import { CtaSection } from "@/components/aveeya/CtaSection";
import { CustomerPage } from "@/components/aveeya/CustomerPage";
import { PageHero } from "@/components/aveeya/PageHero";
import { Section, SectionHeader } from "@/components/aveeya/Section";
import { editorialPhotos } from "@/lib/editorial-photography";

export const metadata: Metadata = { title: "For beauty professionals" };

export default function ForProfessionals() {
  return <CustomerPage>
    <PageHero crumbs={[{ label: "Home", href: "/" }, { label: "For professionals" }]} title="Make booking easier for your clients."
      description="Create a service menu, set your availability, and give clients a direct link to request an appointment."
      actions={<><Button href="/sign-up?intent=stylist">Create a stylist account</Button>
        <Button href="/sign-in?intent=stylist" type="link">Stylist sign in</Button></>} />
    <Section tone="subtle">
      <div className="flex flex-col gap-7 md:gap-12">
        <SectionHeader label="Your workspace" title="From service menu to appointment." />
        <ol className="grid gap-6 lg:grid-cols-3">
          {[
            ["Set up your page", "Add your business details, services, listed prices and availability."],
            ["Share your link", "Send clients directly to your booking page."],
            ["Review requests", "Confirm the details and send a quote from your workspace."],
          ].map(([title, description]) => <li key={title} className="flex flex-col gap-2 border-t border-line py-5">
            <h3 className="text-xl">{title}</h3><p className="text-[15px] leading-6 text-ink-2">{description}</p>
          </li>)}
        </ol>
      </div>
    </Section>
    <CtaSection title="Set up your booking page." description="Use the stylist workspace to publish your services and manage your calendar."
      href="/sign-up?intent=stylist" action="Get started" image={editorialPhotos.stylist} />
  </CustomerPage>;
}
