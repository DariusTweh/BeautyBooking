import { notFound } from "next/navigation";
import { GroupDashboard } from "@/components/group-dashboard";
import { readGroup } from "@/lib/group-booking";
import { readGroupPayment } from "@/lib/group-payments";
import { rowId } from "@/lib/validation";

export const metadata = { title: "Group booking", robots: { index: false } };

export default async function ProfessionalGroup({ params }: { params: Promise<{ id: string }> }) {
  const {id}=await params;
  if (!rowId.safeParse(id).success) notFound();
  const group=await readGroup("event",id);
  if (group.role!=="stylist") notFound();
  const payment=await readGroupPayment(id);
  return <GroupDashboard group={group} payment={payment} workspace/>;
}
