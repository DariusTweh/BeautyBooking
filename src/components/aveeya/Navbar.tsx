"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowUpRight, MapPin, Menu, Search, X } from "lucide-react";
import { Brand } from "@/components/brand";
import { cn } from "./cn";
import { SearchDialog } from "./SearchDialog";

const navLinks = [
  { label: "Explore", href: "/find" },
  { label: "How it works", href: "/help" },
  { label: "For professionals", href: "/for-professionals" },
  { label: "Pricing", href: "/pricing" },
];

/** Mirrors Figma "Navbar" (Breakpoint = Desktop | Tablet | Mobile) + "Mobile Menu / Open". */
export function Navbar({ bookingPath, location }: { bookingPath?: string; location?: string }) {
  const pathname = usePathname();
  const professionalPage = pathname === "/for-professionals";
  const primaryPath = bookingPath ?? (professionalPage ? "/sign-up?intent=stylist" : "/find");
  const primaryLabel = professionalPage ? "Get started" : "Book a visit";
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const isActive = (href: string) => pathname === href || pathname.startsWith(href + "/");

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest("input, textarea, select");
      if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing)) { e.preventDefault(); setSearch(true); }
    };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("scroll", onScroll); window.removeEventListener("keydown", onKey); };
  }, []);
  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = ""; };
  }, [open]);

  return (
    <header className="sticky top-0 z-40">
      <div className="border-b border-line bg-subtle">
        <div className="mx-auto flex max-w-[1440px] items-center justify-center gap-4 px-5 py-2 text-[13px] text-ink-2 md:px-8 lg:justify-between lg:px-20">
          <div className="hidden items-center gap-6 lg:flex">
            <span className="flex items-center gap-2"><MapPin size={14} className="text-accent" />{location ?? "Independent beauty"}</span>
            <span className="h-3 w-px bg-line" />
            <span className="flex items-center gap-2"><span className="size-1.5 rounded-full bg-success" />Clear prices and booking terms</span>
          </div>
          <nav className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2" aria-label="Account access">
            <Link href="/sign-in" className="font-medium hover:underline" prefetch={false}>Customer sign in</Link>
            <Link href="/sign-in?intent=stylist" className="font-medium hover:underline" prefetch={false}>Stylist sign in</Link>
            <Link href="/account" className="hidden hover:underline sm:inline">Your appointments</Link>
          </nav>
        </div>
      </div>

      {/* Main bar */}
      <div className={cn("border-b border-line transition-colors duration-300", scrolled ? "bg-canvas/85 backdrop-blur-md" : "bg-canvas")}>
        <nav aria-label="Main" className={cn("mx-auto flex max-w-[1440px] items-center justify-between gap-3 px-5 py-3.5 transition-[padding] duration-500 md:px-8 md:py-[18px] lg:px-20", scrolled ? "lg:py-4" : "lg:py-[22px]")}>
          <div className="flex flex-col gap-0.5 shrink-0">
            <Brand />
            <span className="type-overline-sm hidden text-accent md:block">Independent beauty booking</span>
          </div>

          <ul className="hidden items-center gap-1.5 lg:flex">
            {navLinks.map((l) => (
              <li key={l.href}>
                <Link
                  href={l.href}
                  aria-current={isActive(l.href) ? "page" : undefined}
                  className={cn(
                    "flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-2.5 text-sm xl:px-3.5 xl:text-[15px] transition-colors",
                    isActive(l.href) ? "bg-subtle font-medium text-ink" : "text-ink-2 hover:text-ink",
                  )}
                >
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>

          <div className="flex items-center gap-2.5 shrink-0">
            <button aria-label="Search (⌘K)" onClick={() => setSearch(true)} className="grid size-10 place-items-center rounded-full border border-line transition-colors hover:border-line-strong md:size-11">
              <Search size={17} strokeWidth={1.6} />
            </button>
            <Link href={primaryPath} className="flex items-center gap-2.5 rounded-full bg-inverse py-2.5 pl-4 pr-4 text-sm font-medium text-on-inverse md:py-1.5 md:pl-5 md:pr-1.5">
              <span className="md:hidden">{professionalPage ? "Join" : "Book"}</span>
              <span className="hidden md:inline">{primaryLabel}</span>
              <span className="hidden size-8 place-items-center rounded-full bg-canvas text-ink md:grid"><ArrowUpRight size={14} strokeWidth={2} /></span>
            </Link>
            <button
              aria-label="Open menu"
              aria-expanded={open}
              aria-controls="mobile-menu"
              onClick={() => setOpen(true)}
              className="grid size-10 place-items-center rounded-full border border-line md:size-11 lg:hidden"
            >
              <Menu size={18} strokeWidth={1.8} />
            </button>
          </div>
        </nav>
      </div>

      <SearchDialog open={search} onClose={() => setSearch(false)} />

      {/* Mobile menu (overlay) */}
      <div
        id="mobile-menu"
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        inert={!open}
        className={cn("fixed inset-0 z-50 flex flex-col bg-canvas transition-opacity lg:hidden", open ? "opacity-100" : "pointer-events-none opacity-0")}
      >
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <Brand />
          <button aria-label="Close menu" onClick={() => setOpen(false)} className="grid size-10 place-items-center rounded-full bg-inverse text-on-inverse">
            <X size={18} strokeWidth={1.8} />
          </button>
        </div>
        <ul className="flex-1 overflow-y-auto px-5 pt-4">
          {navLinks.map((l) => (
            <li key={l.href} className="border-b border-line">
              <Link href={l.href} onClick={() => setOpen(false)} className="flex items-center justify-between py-[18px]">
                <span className="text-[28px] font-light tracking-[-0.015em]">{l.label}</span>
                <ArrowUpRight size={18} className="text-ink-3" />
              </Link>
            </li>
          ))}
          <li className="border-b border-line">
            <Link href="/services" onClick={() => setOpen(false)} className="flex min-h-12 items-center justify-between py-3 text-lg">
              Beauty services <ArrowUpRight aria-hidden size={16} />
            </Link>
          </li>
          <li className="border-b border-line">
            <Link href="/trust-and-protection" onClick={() => setOpen(false)} className="flex min-h-12 items-center justify-between py-3 text-lg">
              Trust and protection <ArrowUpRight aria-hidden size={16} />
            </Link>
          </li>
        </ul>
        <div className="flex flex-col gap-4 bg-subtle px-5 pb-8 pt-6 text-sm text-ink-2">
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            <Link href="/sign-in" onClick={() => setOpen(false)} prefetch={false}>Customer sign in</Link>
            <Link href="/sign-in?intent=stylist" onClick={() => setOpen(false)} prefetch={false}>Stylist sign in</Link>
            <Link href="/account" onClick={() => setOpen(false)}>Your appointments</Link>
          </div>

          <Link href={primaryPath} onClick={() => setOpen(false)} className="flex items-center justify-between rounded-full bg-inverse py-2 pl-6 pr-2 text-[15px] font-medium text-on-inverse">
            {primaryLabel}
            <span className="grid size-10 place-items-center rounded-full bg-canvas text-ink"><ArrowUpRight size={16} strokeWidth={2} /></span>
          </Link>
        </div>
      </div>
    </header>
  );
}
