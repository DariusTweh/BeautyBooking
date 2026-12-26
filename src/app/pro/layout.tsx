import Link from "next/link";
import { Brand } from "@/components/brand";
import { WorkspaceIcon } from "@/components/workspace/icon";
import { WorkspaceNavigation } from "@/components/workspace/navigation";
import { signOut } from "@/app/auth/actions";
import { getOwnBusiness, requireIdentity } from "@/lib/session";
import "./workspace.css";

export default async function ProLayout({ children, appointment }: { children: React.ReactNode; appointment: React.ReactNode }) {
  const [{ email }, business] = await Promise.all([requireIdentity(), getOwnBusiness()]);
  const earnings = process.env.STRIPE_SANDBOX_ENABLED === "true";
  const name = business?.professional_name || email || "Your account";
  const initial = name.trim().charAt(0).toUpperCase();

  return (
    <div className="ws-shell">
      <aside className="ws-sidebar">
        <Brand />
        <WorkspaceNavigation earnings={earnings} />
        <Link className="ws-customer-link" href="/account">Customer mode <WorkspaceIcon name="arrow" /></Link>
      </aside>
      <div className="ws-main">
        <header className="ws-header">
          <div className="ws-mobile-brand"><Brand /></div>
          <p className="ws-business-name">{business?.name ?? "Stylist workspace"}</p>
          <div className="ws-header-actions">
            <Link href="/pro/notifications" className="ws-notice" aria-label="Booking notifications"><WorkspaceIcon name="bell" /></Link>
            <details className="ws-account">
              <summary><span className="ws-avatar" aria-hidden="true">{initial}</span><span>{name}</span><span className="ws-sr-only">Account menu</span><WorkspaceIcon name="chevron" /></summary>
              <div className="ws-account-menu">
                <Link href="/pro/settings">Settings</Link>
                <Link href="/account">Customer mode</Link>
                <form action={signOut}><button className="button secondary">Sign out</button></form>
              </div>
            </details>
          </div>
        </header>
        <div className="ws-content stack">{children}</div>
      </div>
      <WorkspaceNavigation mobile earnings={earnings} />
      {appointment}
    </div>
  );
}
