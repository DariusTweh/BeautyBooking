import { marketingReleaseStatus } from "@/lib/marketing-release";
import { MarketingFacts } from "./MarketingDetails";
import { Section, SectionHeader } from "./Section";

const examples = [
  ["Wig drop-off", "Drop off your wig by Tuesday at 5 p.m. for a Thursday installation."],
  ["Hair preparation", "Arrive with clean, fully dry, detangled hair if your braider’s terms require it."],
  ["Cancellation deadline", "Review your quote’s cancellation terms before the agreed deadline."],
  ["Rescheduling deadline", "Request a new time by the cutoff in your accepted booking terms."],
  ["Appointment start", "Your appointment is Thursday at 2 p.m. Check your booking for the time zone and details."],
  ["Late arrival", "This sample policy allows a 10-minute grace period. Message your professional through the booking if you’re running late."],
  ["Possible extra fees", "Your professional could disclose a detangling fee in the quote, along with when it applies, before you accept."],
] as const;

export function PolicyReminderSection({ professional = false }: { professional?: boolean }) {
  const status = marketingReleaseStatus(process.env.FAVORED_POLICY_REMINDERS_LIVE);
  if (!status) return null;
  const preview = status === "preview";

  return <Section tone="subtle" className="py-14 md:py-20 lg:py-24">
    <div className="grid gap-7 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-16">
      <div className="flex flex-col items-start gap-4">
        <SectionHeader label={preview ? "Planned for launch · Policy-aware reminders" : "Policy-aware reminders"}
          title={professional ? "Fewer missed appointments. Less back-and-forth." : "Be appointment-ready. Avoid unnecessary fees."} />
        <p className="max-w-[51ch] leading-7 text-ink-2">{professional
          ? preview
            ? "Favored is designing reminders that bring your agreed prep instructions and deadlines back to clients before a visit, so everyone knows what to expect."
            : "Reminders based on your accepted booking terms help clients prepare for their visit and remember important deadlines."
          : preview
            ? "Favored is designing reminders for appointment preparation, important deadlines and agreed booking policies."
            : "Favored reminders use your accepted booking terms to keep appointment preparation, deadlines and policies easy to find."}</p>
        {preview && <p className="max-w-[51ch] text-sm leading-6 text-ink-2">These are examples of planned reminders. Current booking updates cover status changes such as quotes and confirmations.</p>}
      </div>
      <div className="flex flex-col gap-3">
        <h3 className="text-lg font-medium">Examples based on a professional’s booking terms</h3>
        <MarketingFacts facts={examples} />
        <p className="text-sm leading-6 text-ink-2">Requirements and deadlines can vary by service and professional. Any additional service fee in these examples is set by the professional, separate from Favored’s booking fee, and must be disclosed before acceptance. A missed reminder, a deadline or a report does not by itself authorize a charge.</p>
      </div>
    </div>
  </Section>;
}

export function FavoredRewardsSection() {
  const status = marketingReleaseStatus(process.env.FAVORED_REWARDS_LIVE);
  if (!status) return null;
  const preview = status === "preview";

  return <Section className="py-14 md:py-20 lg:py-24">
    <div className="grid gap-6 border-y border-line py-7 lg:grid-cols-2 lg:gap-16">
      <SectionHeader label={preview ? "Planned for launch · Favored Rewards" : "Favored Rewards"} title="Good looks. Better rewards." />
      <div className="flex flex-col gap-3">
        <p className="type-statement">{preview ? "Proposed offer: " : "Earn "}$5 toward a future eligible booking after five qualifying completed appointments.</p>
        <p className="max-w-[60ch] text-[15px] leading-6 text-ink-2">Only qualifying completed appointments count. Any required deposit must be paid through Favored. Rewards apply to eligible future bookings as booking credit and have no cash withdrawal option. Program eligibility and redemption terms apply.</p>
        {preview && <p className="text-sm text-ink-2">Rewards are currently unavailable. Eligibility and redemption terms are under review.</p>}
      </div>
    </div>
  </Section>;
}
