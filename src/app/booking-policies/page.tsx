import type { Metadata } from "next";
import { Button } from "@/components/aveeya/Button";
import { CustomerPage } from "@/components/aveeya/CustomerPage";
import { FaqItem } from "@/components/aveeya/FaqItem";
import { PageHero } from "@/components/aveeya/PageHero";
import { Section } from "@/components/aveeya/Section";

export const metadata: Metadata = { title: "Booking policies" };

export default function BookingPolicies() {
  return <CustomerPage>
    <PageHero crumbs={[{ label: "Home", href: "/" }, { label: "Booking policies" }]} title="Booking policies"
      description="Review the terms and payment breakdown on your stylist’s quote before accepting it." />
    <Section tone="subtle">
      <div className="flex flex-col gap-6 md:gap-10">
        <div>
          <FaqItem question="Requests and availability" answer="A request asks the professional to review the service and time. Check your appointment page to see when the slot is held or confirmed." defaultOpen />
          <FaqItem question="Quotes, deposits, and fees" answer="The quote shows the stylist’s price and duration. If checkout is required, it shows the amount due, any applicable booking fee, and the remaining service balance." />
          <FaqItem question="Cancellation and changes" answer="The terms in your quote apply to your appointment. Open your appointment for the available cancellation and rescheduling actions." last />
        </div>
        <div><Button href="/account">View your appointments</Button></div>
      </div>
    </Section>
  </CustomerPage>;
}
