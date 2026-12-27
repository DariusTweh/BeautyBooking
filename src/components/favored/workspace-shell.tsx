import { ProNavigation } from "@/components/pro-navigation";

export function WorkspaceShell({ children, name, email, preview }: {
  children: React.ReactNode;
  name: string;
  email?: string;
  preview?: string;
}) {
  return <div className="fv-workspace">
    <div className="fv-frame">
      <ProNavigation name={name} email={email} preview={preview} />
      <div className="fv-main">
        {children}
      </div>
    </div>
  </div>;
}

export function bookingPreview(business: { status: string; visibility: string; slug: string } | null) {
  if (!business) return "/pro/setup";
  if (business.status === "draft" || (business.status === "published" && business.visibility === "invite_only")) {
    return "/pro/setup/preview";
  }
  if (business.status === "published") return `/book/${business.slug}`;
}
