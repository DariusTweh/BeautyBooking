import type { Metadata } from "next";
import Link from "next/link";
import "@fontsource-variable/dm-sans";
import "@fontsource/instrument-serif/400.css";
import "@fontsource/instrument-serif/400-italic.css";
import { Brand } from "@/components/brand";
import { site } from "@/lib/site";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: site.name, template: `%s · ${site.name}` },
  description: "Find an independent beauty professional by name or create a booking profile for your own business.",
};

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main">Skip to content</a>
        <header className="site-header">
          <div className="wrap header-inner">
            <Brand />
            <nav aria-label="Main navigation">
              <Link href="/find">Find by name</Link>
              <Link href="/sign-in?intent=stylist">For professionals</Link>
              <Link className="header-account" href="/account">Account</Link>
            </nav>
          </div>
        </header>
        <main id="main" tabIndex={-1}>{children}</main>
        <footer className="site-footer">
          <div className="wrap footer-inner"><Brand /><small>Independent beauty booking</small></div>
        </footer>
      </body>
    </html>
  );
}
