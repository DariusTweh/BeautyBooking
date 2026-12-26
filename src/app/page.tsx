import Link from "next/link";
import { HomeHero } from "@/components/customer/home-hero";
import { Section, SectionHeader } from "@/components/customer/sections";
import styles from "@/components/customer/customer.module.css";

const serviceCategories = [
  ["Braids", "braid"], ["Hair styling", "hair"], ["Nails", "nail"],
  ["Lashes and brows", "lash"], ["Makeup", "makeup"],
];

const steps = [
  ["Find your professional", "Open a public profile by name or use the booking link your stylist shares."],
  ["Make it yours", "Pick a service, add the extras you want, and request a time."],
  ["Review your quote", "Check the price, duration, cancellation terms, and any deposit before you accept."],
  ["Manage your appointment", "Find booking updates, messages, and any remaining balance in your account."],
];

export default function Home() {
  return <>
    <HomeHero />
    <Section id="services">
      <SectionHeader title="Explore beauty services" description="Start with a professional’s name, then narrow their service menu." />
      <ul className={styles.categoryList}>{serviceCategories.map(([label, query]) => <li key={label}>
        <Link href={`/find?service=${query}`}>{label} <span aria-hidden="true">↗</span></Link>
      </li>)}</ul>
    </Section>
    <Section id="how-it-works" tone="subtle">
      <SectionHeader label="How it works" title="From inspiration to appointment." />
      <ol className={styles.howGrid}>
        {steps.map(([title, description]) => <li key={title}><h3>{title}</h3><p>{description}</p></li>)}
      </ol>
    </Section>
    <Section id="booking-terms" tone="subtle">
      <SectionHeader label="Booking terms" title="Know what you’re agreeing to."
        description="Your stylist’s quote shows the service price and terms. If a deposit is required, you’ll see the amount before checkout. Find the applicable cancellation terms and payment status in your appointment." />
    </Section>
    <Section tone="inverse">
      <SectionHeader label="For beauty professionals" title="Make it easier for clients to book you."
        description="Publish your services, share your booking page, and manage appointments from your stylist workspace."
        aside={<Link href="/sign-up?intent=stylist" className="button secondary">Open pro workspace <span aria-hidden="true">↗</span></Link>} />
    </Section>
  </>;
}
