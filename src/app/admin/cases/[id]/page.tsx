import Link from "next/link";
import { notFound } from "next/navigation";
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
  return <div className="wrap narrow page-space stack"><Link href="/admin">← Staff dashboard</Link><CasePanel detail={detail} staff />{detail.booking && <StaffAppointmentEvidence id={detail.booking} />}</div>;
}
