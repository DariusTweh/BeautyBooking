import { Button } from "@/components/aveeya/Button";
import { CustomerPage } from "@/components/aveeya/CustomerPage";
import { MarketingFacts } from "@/components/aveeya/MarketingDetails";
import { PageHero } from "@/components/aveeya/PageHero";
import { Section, SectionHeader } from "@/components/aveeya/Section";
import { bookingFeeExplanation } from "@/lib/booking-payment-copy";
import { money } from "@/lib/format";
import { individualBookingFee, individualBookingFeeCents, marketingMetadata } from "@/lib/public-marketing";

export const metadata = marketingMetadata(
  "Favored Pricing | Transparent Booking Fees",
  "A flat $2.99 individual booking fee for clients, $0 mandatory monthly subscription for professionals, and 0% commission on direct and repeat clients.",
);

const servicePrice = 20_000;
const deposit = 5_000;
const transaction = [
  ["Appointment value", servicePrice],
  ["Required deposit", deposit],
  ["Favored booking fee", individualBookingFeeCents],
  ["Initial customer payment", deposit + individualBookingFeeCents],
  ["Remaining service balance", servicePrice - deposit],
  ["Total customer payment", servicePrice + individualBookingFeeCents],
] as const;

export default function Pricing() {
  return <CustomerPage>
    <PageHero crumbs={[{ label: "Home", href: "/" }, { label: "Pricing" }]} title="Clear pricing for both sides."
      description="Clients pay the professional’s service price and a flat individual booking fee. Professionals can run their booking workspace without a mandatory subscription." />
    <Section tone="subtle" className="py-14 md:py-20 lg:py-24">
      <div className="grid gap-10 lg:grid-cols-2 lg:gap-16">
        <div className="flex flex-col gap-5">
          <SectionHeader label="For professionals" title="$0 mandatory subscription." />
          <MarketingFacts facts={[
            ["0% direct-client commission", "Bring your customers and share your own booking link."],
            ["0% repeat-client commission", "Favored takes no commission on returning clients."],
            ["Applicable processing costs", "Standard provider processing costs may apply to your earnings under the payment configuration."],
            ["Workspace included", "Publish your menu, manage availability and requests, send quotes, and track appointment and payment records."],
          ]} />
        </div>
        <div className="flex flex-col gap-5">
          <SectionHeader label="For clients" title={individualBookingFee + " per individual booking."} />
          <MarketingFacts facts={[
            ["What the booking fee supports", bookingFeeExplanation],
            ["Service price", "Your professional sets their service prices. A quote shows the final service price when the booking requires review."],
            ["Deposit due", "Where required, checkout shows your deposit, the booking fee and the remaining service balance. The deposit goes toward the service price."],
            ["Changes and cancellations", "Review the applicable cancellation and refund terms on your quote before accepting and paying. Review any extra service fees your professional discloses before you agree."],
          ]} />
        </div>
      </div>
    </Section>
    <Section className="py-14 md:py-20 lg:py-24">
      <div className="grid gap-7 lg:grid-cols-2 lg:gap-16">
        <div className="flex flex-col items-start gap-4">
          <SectionHeader label="Example transaction" title="A $200 appointment."
            description="This example uses a $50 deposit. The deposit amount and cancellation terms for your appointment appear in its booking terms." />
          <p className="max-w-[50ch] text-[15px] leading-6 text-ink-2">These are launch pricing terms. This preview uses test payments. Processing costs depend on the payment provider and configuration.</p>
          <Button href="/booking-policies" type="link" className="min-h-11">Read the booking policies</Button>
        </div>
        <dl className="divide-y divide-line border-y border-line">
          {transaction.map(([label, amount]) => <div key={label} className="flex justify-between gap-3 py-3.5 last:font-medium">
            <dt>{label}</dt><dd className="tabular-nums">{money(amount)}</dd>
          </div>)}
        </dl>
      </div>
    </Section>
    <Section tone="subtle" className="py-12 md:py-16 lg:py-20">
      <div className="flex flex-wrap items-center gap-4">
        <Button href="/find">Find your professional</Button>
        <Button href="/for-professionals" type="secondary">Explore Favored for stylists</Button>
      </div>
    </Section>
  </CustomerPage>;
}
