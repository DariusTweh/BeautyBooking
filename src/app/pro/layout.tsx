import Link from "next/link";
import { requireIdentity } from "@/lib/session";

export default async function ProLayout({ children }: { children: React.ReactNode }) {
  await requireIdentity();
  return (
    <div className="wrap narrow page-space stack">
      <nav aria-label="Professional navigation" className="pro-nav">
        <Link href="/pro">Overview</Link>
        <Link href="/pro/services">Services</Link>
        <Link href="/pro/calendar">Calendar</Link>
        {process.env.STRIPE_SANDBOX_ENABLED === "true" && <Link href="/pro/earnings">Earnings</Link>}
        <Link href="/pro/settings">Profile settings</Link>
        <Link className="switch-mode" href="/account">Customer mode ↗</Link>
      </nav>
      {children}
    </div>
  );
}
