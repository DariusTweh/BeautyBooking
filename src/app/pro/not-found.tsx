import { AveeyaAction, EmptyState, PageHeading } from "@/components/favored/ui";

export default function WorkspaceNotFound() {
  return <div className="fv-workflow">
    <PageHeading title="Page unavailable" />
    <EmptyState action={<AveeyaAction href="/pro" variant="secondary">Back to overview</AveeyaAction>}>
      This link may have changed or the record may be unavailable to this account.
    </EmptyState>
  </div>;
}
