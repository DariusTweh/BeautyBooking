import Link from "next/link";
import { notFound } from "next/navigation";
import { CasePanel } from "@/components/trust-panels";
import { readTrust } from "@/lib/trust";
import { rowId } from "@/lib/validation";

export const metadata = { title: "Support case", robots: { index: false } };

export default async function SupportCasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!rowId.safeParse(id).success) notFound();
  const detail = await readTrust("case",id);
  return <div className="wrap narrow page-space stack"><Link href="/account">← Your account</Link><CasePanel detail={detail} /></div>;
}
