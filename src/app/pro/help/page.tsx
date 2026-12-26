import { TextLink, WorkspaceHeading, WorkspacePanel } from "@/components/workspace/ui";

export default function Help() {
  return <>
    <WorkspaceHeading title="Help & Support" description="Find help with setup, payments, and individual appointments." />
    <div className="ws-split">
      <WorkspacePanel title="Set up your workspace"><p>Review the steps for setting up services, working hours, and your booking page.</p><TextLink href="/pro">Open Overview</TextLink></WorkspacePanel>
      <WorkspacePanel title="Payments and professional checks"><p>Review payment readiness and any restrictions that need your attention.</p><TextLink href="/pro/trust">View checks and payment readiness</TextLink></WorkspacePanel>
      <WorkspacePanel title="Help with an appointment"><p>Open the appointment to message the client, view updates, or submit a report.</p><TextLink href="/pro/calendar">Find an appointment</TextLink></WorkspacePanel>
    </div>
  </>;
}
