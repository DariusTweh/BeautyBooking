import { Button } from "@/components/aveeya/Button";
import { CustomerPage } from "@/components/aveeya/CustomerPage";
import { MarketingFacts } from "@/components/aveeya/MarketingDetails";
import { PageHero } from "@/components/aveeya/PageHero";
import { Section, SectionHeader } from "@/components/aveeya/Section";
import { bookingFeeExplanation } from "@/lib/booking-payment-copy";
import { individualBookingFee, marketingMetadata, stylistSignIn } from "@/lib/public-marketing";

export const metadata = marketingMetadata(
  "Trust and Protection | Favored",
  "See how Favored documents service pricing, deposits, booking agreements and payment records for clients and independent beauty professionals.",
);

export default function TrustAndProtection() {
  return <CustomerPage>
    <PageHero crumbs={[{ label: "Home", href: "/" }, { label: "Trust and protection" }]} title="Trust and protection"
      description="Keep the deposit, accepted agreement and payment record with the appointment. Both sides can see what they agreed to and where to get help." />
    <Section tone="subtle" className="py-14 md:py-20 lg:py-24">
      <div className="grid gap-10 lg:grid-cols-2 lg:gap-16">
        <div className="flex flex-col items-start gap-5">
          <SectionHeader label="For clients" title="Book the look. Protect your deposit." />
          <MarketingFacts facts={[
            ["Before you pay", "Review the service price, any required deposit, the booking fee and the remaining balance."],
            ["Booking fee", individualBookingFee + " per individual booking. " + bookingFeeExplanation],
            ["If plans change", "Read the applicable cancellation and refund terms, then check the appointment for available actions. Review any possible fee your professional discloses before accepting."],
            ["After you book", "Check your appointment for confirmation, your quote or agreement, and available payment records."],
            ["If there’s an issue", "Use the support options on the appointment to report a problem or request a review."],
          ]} />
          <Button href="/account" type="secondary">View your appointments</Button>
        </div>
        <div className="flex flex-col items-start gap-5">
          <SectionHeader label="For professionals" title="Protect your time and your earnings." />
          <MarketingFacts facts={[
            ["Deposits", "Where payments are enabled, collect required deposits through Favored and check the payment status from the appointment."],
            ["Documented terms", "Send service details, pricing and cancellation terms with your quote. The accepted agreement remains with the booking."],
            ["Payment records", "Look up deposits and balances from appointments. Earnings shows available records and payout status for eligible connected accounts."],
            ["Dispute records", "Keep the accepted agreement, payment history and booking timeline available if an issue needs review. Participants can add information to an open support case."],
          ]} />
          <Button href={stylistSignIn} type="secondary">Open the stylist workspace</Button>
        </div>
      </div>
    </Section>
    <Section className="py-14 md:py-20 lg:py-24">
      <div className="flex flex-col items-start gap-5">
        <SectionHeader title="Understand the terms."
          description="Your appointment’s terms and payment status determine the options available to you. Refund requests and disputes are reviewed under the applicable policy and payment status. This preview uses test payments." />
        <div className="flex flex-wrap gap-3">
          <Button href="/booking-policies">Booking and payment policies</Button>
          <Button href="/pricing" type="secondary">Pricing and deposits</Button>
          <Button href="/help" type="link" className="min-h-11">Get booking help</Button>
        </div>
      </div>
    </Section>
  </CustomerPage>;
}
