import type { Metadata } from "next";
import { Button } from "@/components/aveeya/Button";
import { CustomerPage } from "@/components/aveeya/CustomerPage";
import { FaqItem } from "@/components/aveeya/FaqItem";
import { Method } from "@/components/aveeya/Method";
import { PageHero } from "@/components/aveeya/PageHero";
import { Section, SectionHeader } from "@/components/aveeya/Section";

export const metadata: Metadata = { title: "Booking help" };

export default function Help() {
  return <CustomerPage>
    <PageHero crumbs={[{ label: "Home", href: "/" }, { label: "Help" }]} title="Booking help"
      description="Find answers about requests, quotes, changes, and payments." />
    <Section tone="subtle">
      <div className="flex flex-col gap-6 md:gap-10">
        <SectionHeader title="Your appointment" />
        <div>
          <FaqItem question="Can I book from a link my professional sent?" answer="Yes. Open the link to see the professional and their services. Sign in when you are ready to send a request." defaultOpen />
          <FaqItem question="How do I check my quote or payment?" answer="Open the appointment in your account. The quote and any deposit or remaining balance appear there when they are available." />
          <FaqItem question="Where can I request a change or get help?" answer="Open your appointment to see the available changes, messages, and support options." last />
        </div>
        <div className="flex flex-wrap gap-3">
          <Button href="/account">Your appointments</Button><Button href="/booking-policies" type="secondary">Booking policies</Button>
        </div>
      </div>
    </Section>
    <Method />
  </CustomerPage>;
}
