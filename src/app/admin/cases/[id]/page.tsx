import { ReleasedDeposit } from "@/components/released-deposit";
import { StaffInvoiceEvidence } from "@/components/appointment-invoice";
import { appointmentInvoice } from "@/lib/appointment-invoice";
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
  const { client } = await getIdentity();
  const invoiceResult = detail.booking ? await client.rpc("favored_individual_invoice", { wanted: detail.booking }) : null;
  const invoice = appointmentInvoice.safeParse(invoiceResult?.data).data;
  return <div className="fv-group-workflow"><div className="fv-workflow fv-stack">
    <div><AveeyaAction href="/admin" variant="secondary">Back to Favored HQ</AveeyaAction></div>
    {detail.booking && detail.kind === "refund" && <ReleasedDeposit booking={detail.booking} staff />}
    <CasePanel detail={detail} staff />
    <StaffCaseWork id={id} />
    {invoice && detail.booking && <StaffInvoiceEvidence invoice={invoice} timezone="UTC" booking={detail.booking} caseId={id} canDecide={detail.canDecide} />}
    {detail.booking && <StaffAppointmentEvidence id={detail.booking} />}
  </div></div>;
}
