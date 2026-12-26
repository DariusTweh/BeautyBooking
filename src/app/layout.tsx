import type { Metadata } from "next";
import "@fontsource-variable/dm-sans";
import "@fontsource/instrument-serif/400.css";
import "@fontsource/instrument-serif/400-italic.css";
import { CustomerFooter, CustomerNav } from "@/components/customer/navigation";
import "./style-layers.css";
import "./aveeya-booking.css";

export const metadata: Metadata = {
  title: { default: "Favored", template: "%s · Favored" },
  description: "Find and book independent beauty professionals with Favored.",
};

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en">
    <body>
      <a className="skip-link" href="#main">Skip to content</a>
      <CustomerNav />
      <main id="main" tabIndex={-1}>{children}</main>
      <CustomerFooter />
    </body>
  </html>;
}
