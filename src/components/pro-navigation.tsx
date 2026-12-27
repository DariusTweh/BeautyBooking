"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import {
  ArrowUpRight, CalendarDays, ChevronDown, CircleDollarSign, ClipboardList,
  ExternalLink, LayoutDashboard, Menu, Settings, Sparkles, Users, X,
} from "lucide-react";
import { signOut } from "@/app/auth/actions";
import { FavoredWordmark } from "./favored/ui";

const destinations = [
  { href: "/pro", label: "Overview", Icon: LayoutDashboard },
  { href: "/pro/calendar", label: "Calendar", Icon: CalendarDays },
  { href: "/pro/requests", label: "Booking requests", Icon: ClipboardList },
  { href: "/pro/clients", label: "Clients", Icon: Users },
  { href: "/pro/services", label: "Services", Icon: Sparkles },
  { href: "/pro/earnings", label: "Earnings", Icon: CircleDollarSign },
  { href: "/pro/settings", label: "Profile settings", Icon: Settings },
];

export function ProNavigation({ name, email, preview }: { name: string; email?: string; preview?: string }) {
  const path = usePathname();
  const params = useSearchParams();
  const requests = path === "/pro/requests" || (path === "/pro/calendar" && params.get("view") === "requests");
  const menu = useRef<HTMLDialogElement>(null);
  const account = useRef<HTMLDetailsElement>(null);
  const initials = name.trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]?.toUpperCase()).join("") || "F";

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 64rem)");
    const closeOnDesktop = () => { if (desktop.matches) menu.current?.close(); };
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, []);

  function accountLinks() {
    return <>
      <Link href="/pro/more" onClick={() => { menu.current?.close(); account.current?.removeAttribute("open"); }}>Workspace shortcuts <ArrowUpRight size={15} aria-hidden /></Link>
    <Link href="/account" onClick={() => { menu.current?.close(); account.current?.removeAttribute("open"); }}>Customer account <ArrowUpRight size={15} aria-hidden /></Link>
      <form action={signOut}><button type="submit">Sign out</button></form>
    </>;
  }

  function navigation() {
    return <nav aria-label="Professional navigation">
      <ul>
        {destinations.map(({ href, label, Icon }) => {
          const matches = path === href || (href !== "/pro" && path.startsWith(`${href}/`));
          const active = label === "Booking requests" ? requests : matches && !(requests && href === "/pro/calendar");
          return <li key={href}><Link href={href} aria-current={active ? "page" : undefined} onClick={() => menu.current?.close()}>
            <Icon size={17} strokeWidth={1.65} aria-hidden />{label}
          </Link></li>;
        })}
        {preview && <li className="fv-preview-link"><Link href={preview} onClick={() => menu.current?.close()}
          aria-current={path === preview ? "page" : undefined}>
          <ExternalLink size={17} strokeWidth={1.65} aria-hidden />Booking page preview
        </Link></li>}
      </ul>
    </nav>;
  }

  return <>
    <header className="fv-topbar">
      <div className="fv-topbar-inner">
        <div className="fv-brand"><FavoredWordmark /><span>Professional workspace</span></div>
        <details className="fv-account" ref={account}>
          <summary><span className="fv-avatar" aria-hidden>{initials}</span><span>{name}</span><ChevronDown size={15} aria-hidden /></summary>
          <div className="fv-account-links">{email && <p>{email}</p>}{accountLinks()}</div>
        </details>
        <button className="fv-icon-button fv-open-menu" type="button" aria-label="Open workspace menu"
          aria-haspopup="dialog" aria-controls="workspace-menu" onClick={() => menu.current?.showModal()}>
          <Menu size={20} strokeWidth={1.8} aria-hidden />
        </button>
      </div>
    </header>
    <aside className="fv-sidebar">{navigation()}</aside>
    <dialog className="fv-menu" ref={menu} id="workspace-menu" aria-labelledby="workspace-menu-title">
      <div className="fv-menu-header">
        <h2 id="workspace-menu-title">Workspace menu</h2>
        <form method="dialog"><button className="fv-icon-button" type="submit" aria-label="Close workspace menu"><X size={20} aria-hidden /></button></form>
      </div>
      {navigation()}
      <div className="fv-mobile-account">
        <div><span className="fv-avatar" aria-hidden>{initials}</span><strong>{name}</strong></div>
        {email && <p>{email}</p>}
        {accountLinks()}
      </div>
    </dialog>
  </>;
}
