import { AveeyaAction, PageHeading, SectionHeading } from "@/components/favored/ui";

export default function Help() {
  return <>
    <PageHeading title="Help & Support" description="Find help with setup, payments, and individual appointments." />
    <section className="fv-card fv-stack">
      <SectionHeading title="Set up your workspace" />
      <p>Review your services, working hours, and booking page.</p>
      <AveeyaAction href="/pro" variant="link">Open overview</AveeyaAction>
    </section>
    <section className="fv-card fv-stack">
      <SectionHeading title="Payments and professional checks" />
      <p>Review payment readiness and restrictions that need attention.</p>
      <AveeyaAction href="/pro/trust" variant="link">View checks and payment readiness</AveeyaAction>
    </section>
    <section className="fv-card fv-stack">
      <SectionHeading title="Help with an appointment" />
      <p>Open an appointment to message the client, view updates, or submit a report.</p>
      <AveeyaAction href="/pro/calendar" variant="link">Find an appointment</AveeyaAction>
    </section>
  </>;
}
