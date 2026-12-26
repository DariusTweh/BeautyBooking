"use client";

// Adapted from the licensed Aveeya layout Navbar and Footer hierarchy.
import Link from "next/link";
import { useEffect, useRef } from "react";
import { Brand } from "@/components/brand";
import { Container } from "./sections";
import styles from "./customer.module.css";

const menu = [
  { title: "Explore", href: "/find" },
  { title: "How it works", href: "/#how-it-works" },
  { title: "For professionals", href: "/sign-in?intent=stylist" },
  { title: "Sign in", href: "/sign-in" },
];

export function CustomerNav() {
  const mobile = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function handleEscape(event: KeyboardEvent) {
      const menu = mobile.current;
      if (event.key === "Escape" && menu?.open && menu.contains(document.activeElement)) {
        menu.open = false;
        menu.querySelector("summary")?.focus();
      }
    }
    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, []);
  function closeMobile() {
    if (mobile.current) mobile.current.open = false;
  }

  return <header className={`site-header ${styles.header}`}>
    <Container className={styles.headerInner}>
      <Brand />
      <nav className={styles.desktopNav} aria-label="Main navigation">
        {menu.map(item => <Link key={item.href} href={item.href}>{item.title}</Link>)}
        <Link href="/account">Account</Link>
        <Link href="/sign-up" className="button">Get started</Link>
      </nav>
      <details className={styles.mobileNav} ref={mobile}>
        <summary>Menu</summary>
        <nav aria-label="Mobile navigation">
          {menu.map(item => <Link key={item.href} href={item.href} onClick={closeMobile}>{item.title}</Link>)}
          <Link href="/account" onClick={closeMobile}>Account</Link>
          <Link href="/sign-up" onClick={closeMobile}>Get started</Link>
        </nav>
      </details>
    </Container>
  </header>;
}

export function CustomerFooter() {
  return <footer className={`site-footer ${styles.footer}`}>
    <Container className={styles.footerInner}>
      <div><Brand /><p>Beauty, booked with confidence.</p></div>
      <nav aria-label="Footer">
        <Link href="/find">Explore</Link>
        <Link href="/#how-it-works">How it works</Link>
        <Link href="/#booking-terms">Booking and payment terms</Link>
        <Link href="/account">Appointments and support</Link>
        <Link href="/sign-up?intent=stylist">For professionals</Link>
      </nav>
    </Container>
  </footer>;
}
