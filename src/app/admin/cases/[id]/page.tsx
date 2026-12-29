import { AveeyaAction } from "@/components/favored/ui";
import "@/components/favored/workspace.css";
import { notFound } from "next/navigation";
import { StaffCaseWork } from "@/components/staff-case-work";
import { StaffAppointmentEvidence } from "@/components/staff-appointment-evidence";
import { CasePanel } from "@/components/trust-panels";
import { readTrust } from "@/lib/trust";
import { rowId } from "@/lib/validation";
import { getIdentity } from "@/lib/session";

export const metadata = { title: "Staff case review", robots: { index: false } };

export default async function StaffCasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!rowId.safeParse(id).success || !(await getIdentity()).userId) notFound();
  const detail = await readTrust("staff_case",id);
  return <div className="fv-group-workflow"><div className="fv-workflow fv-stack">
    <div><AveeyaAction href="/admin" variant="secondary">Back to Favored HQ</AveeyaAction></div>
    <CasePanel detail={detail} staff />
    <StaffCaseWork id={id} />
    {detail.booking && <StaffAppointmentEvidence id={detail.booking} />}
  </div></div>;
}
