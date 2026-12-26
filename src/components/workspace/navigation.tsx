"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { WorkspaceIcon } from "./icon";

const items = [
  { label: "Overview", icon: "overview", href: "/pro", group: "Workspace" },
  { label: "Calendar", icon: "calendar", href: "/pro/calendar", group: "Workspace" },
  { label: "Requests", icon: "requests", href: "/pro/requests", group: "Workspace" },
  { label: "Clients", icon: "clients", href: "/pro/clients", group: "Workspace" },
  { label: "Services", icon: "services", href: "/pro/services", group: "Workspace" },
  { label: "Earnings", icon: "earnings", href: "/pro/earnings", group: "Business" },
  { label: "My Booking Page", icon: "profile", href: "/pro/booking-page", group: "Business" },
  { label: "Settings", icon: "settings", href: "/pro/settings", group: "Account" },
  { label: "Help & Support", icon: "help", href: "/pro/help", group: "Account" },
] as const;
const primary = new Set(["overview", "calendar", "requests", "earnings"]);

export function WorkspaceNavigation({ mobile, earnings }: { mobile?: boolean; earnings: boolean }) {
  const pathname = usePathname();
  const visible = items.filter(item => earnings || item.icon !== "earnings");

  function itemLink(item: typeof items[number], label = item.label as string) {
    const active = (item.icon === "calendar" && pathname.startsWith("/pro/appointments/")) || pathname === item.href || (item.href !== "/pro" && pathname.startsWith(item.href + "/"));
    return <Link key={item.href} href={item.href} aria-current={active ? "page" : undefined}>
      <WorkspaceIcon name={item.icon} /><span>{label}</span>
    </Link>;
  }

  const moreActive = pathname === "/pro/more" || visible.some(item => !primary.has(item.icon) &&
    (pathname === item.href || pathname.startsWith(item.href + "/")));

  if (mobile) return <nav aria-label="Mobile workspace" className="ws-bottom">
    {visible.filter(item => primary.has(item.icon)).map(item => itemLink(item, item.icon === "overview" ? "Today" : item.label))}
    <Link href="/pro/more" aria-current={moreActive ? "page" : undefined}><WorkspaceIcon name="more" /><span>More</span></Link>
  </nav>;

  return <nav aria-label="Stylist workspace" className="ws-nav">
    {["Workspace", "Business", "Account"].map(group => <div key={group} className="ws-nav-group">
      <p>{group}</p>
      {visible.filter(item => item.group === group).map(item => itemLink(item))}
    </div>)}
  </nav>;
}

export function WorkspaceMoreLinks() {
  return <div className="ws-nav">
    {items.filter(item => !primary.has(item.icon)).map(item =>
      <Link key={item.href} href={item.href}><WorkspaceIcon name={item.icon} />{item.label}<WorkspaceIcon name="chevron" /></Link>)}
  </div>;
}
