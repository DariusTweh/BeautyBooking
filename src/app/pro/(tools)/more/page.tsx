import { AveeyaAction, PageHeading } from "@/components/favored/ui";

export default function More() {
  return <><PageHeading title="Workspace shortcuts" />
    <nav aria-label="Additional tools" className="fv-card fv-actions">
      <AveeyaAction variant="secondary" href="/pro/booking-page">My Booking Page</AveeyaAction>
      <AveeyaAction variant="secondary" href="/pro/notifications">Notifications</AveeyaAction>
      <AveeyaAction variant="secondary" href="/pro/help">Help & Support</AveeyaAction>
      <AveeyaAction variant="secondary" href="/pro/trust">Trust and verification</AveeyaAction>
    </nav>
  </>;
}
