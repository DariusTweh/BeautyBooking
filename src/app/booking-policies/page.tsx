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
          <FaqItem question="When is my appointment confirmed?" answer="A request needs your professional’s review. After you accept the quote, pay any required deposit and check the appointment for confirmed status." defaultOpen />
          <FaqItem question="What is the difference between a listed price and a quote?" answer="Your professional can list a starting price. For requests, their quote shows the service price, duration and booking terms for you to review and accept." />
          <FaqItem question="What am I paying?" answer="Checkout shows the service price, booking fee and deposit due now. The deposit counts toward the service price. A booking fee is a separate line. If a balance remains, check your appointment after the service for payment instructions." />
          <FaqItem question="What happens if someone cancels or misses the appointment?" answer="Open the appointment to review its cancellation terms and available actions. If a payment is under review, the appointment shows the refund status when available." />
          <FaqItem question="How do refunds and reports work?" answer="Use the support options on your appointment to report a problem or request review. The appointment shows the payment and refund status. Disputes or payment discrepancies may need review." />
          <FaqItem question="What do professional checks mean?" answer="Each check covers only the item and scope shown. Identity, applicable licensing or exemption, and insurance are recorded separately. “Not recorded” means Favored has no recorded result for that check." last />
        </div>
        <div className="flex flex-wrap items-center gap-4"><Button href="/account">View your appointments</Button><Button href="/pricing" type="link" className="min-h-11">See pricing</Button></div>
      </div>
    </Section>
  </CustomerPage>;
}
