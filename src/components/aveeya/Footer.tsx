import Link from "next/link";
import { Brand } from "@/components/brand";

const footerColumns = [
  { title: "Explore", links: [["Find professionals", "/find"], ["Beauty services", "/services"], ["How it works", "/help"], ["Pricing", "/pricing"]] },
  { title: "Booking support", links: [["Trust and protection", "/trust-and-protection"], ["Booking policies", "/booking-policies"], ["Legal Center", "/legal"], ["Your appointments", "/account"], ["Customer sign in", "/sign-in"]] },
  { title: "For professionals", links: [["Why Favored", "/for-professionals"], ["Create a stylist account", "/sign-up?intent=stylist"], ["Stylist sign in", "/sign-in?intent=stylist"]] },
];
/** Mirrors Figma "Footer" (Breakpoint = Desktop | Tablet | Mobile). */
export function Footer() {
  return (
    <footer className="bg-canvas">
      <div className="mx-auto flex max-w-[1440px] flex-col gap-10 px-5 pb-8 pt-14 md:gap-14 md:px-8 md:pt-[72px] lg:px-20 lg:pt-24">
        <div className="flex flex-col gap-12 lg:flex-row lg:justify-between">
          <div className="flex w-full shrink-0 flex-col gap-3 lg:w-52">
            <Brand />
            <Link href="/help#booking-help" className="w-fit text-[15px] hover:text-ink-2">Help and support</Link>
          </div>
          <div className="grid grid-cols-2 gap-x-6 gap-y-8 md:grid-cols-3 md:gap-12 lg:flex lg:gap-20">
            {footerColumns.map((col) => (
              <div key={col.title} className="flex flex-col gap-3">
                <p className="type-overline text-ink-3">{col.title}</p>
                {col.links.map(([label, href]) => (
                  <Link key={label} href={href} prefetch={href.startsWith("/sign-") ? false : undefined} className="text-[15px] hover:text-ink-2">{label}</Link>
                ))}
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-3 border-t border-line pt-5 text-[13px] text-ink-2 md:flex-row md:justify-between">
          <p>© {new Date().getFullYear()} Favored.</p>
        </div>
      </div>
    </footer>
  );
}
