import { notFound } from "next/navigation";
import { AveeyaAction, PageHeading } from "@/components/favored/ui";
import { getIdentity } from "@/lib/session";
import { readTrust } from "@/lib/trust";
import { DirectoryLookup } from "./results";
import "@/components/favored/workspace.css";

export const metadata = { title: "Directory · Favored HQ", robots: { index: false } };

export default async function StaffDirectory() {
  if (!(await getIdentity()).userId) notFound();
  const roles = await readTrust("staff");
  if (!roles.includes("support") && !roles.includes("verification")) notFound();

  return <div className="fv-group-workflow"><div className="fv-workflow fv-stack">
    <PageHeading title="Directory" actions={<AveeyaAction href="/admin" variant="secondary">Back to Favored HQ</AveeyaAction>} />
    <DirectoryLookup scope="stylist" />
    {roles.includes("support") && <DirectoryLookup scope="customer" />}
  </div></div>;
}
