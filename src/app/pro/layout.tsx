import type { Metadata } from "next";
import { bookingPreview, WorkspaceShell } from "@/components/favored/workspace-shell";
import { getOwnBusiness, requireIdentity } from "@/lib/session";
import "@/components/favored/workspace.css";

export const metadata: Metadata = {
  title: { default: "Professional workspace · Favored", template: "%s · Favored" },
};

export default async function ProLayout({ children, appointment }: { children: React.ReactNode; appointment: React.ReactNode }) {
  const { email } = await requireIdentity();
  const business = await getOwnBusiness();
  return <WorkspaceShell name={business?.professional_name || "Your account"} email={email}
    preview={bookingPreview(business)}>{children}{appointment}</WorkspaceShell>;
}
