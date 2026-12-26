import Link from "next/link";
import { Brand } from "@/components/brand";

const footerColumns = [
  { title:"Explore", links:[["Beauty services","/services"],["Find professionals","/find"]] },
  { title:"Bookings", links:[["Customer sign in","/sign-in"],["Appointments","/account"],["Help","/help"],["Booking policies","/booking-policies"]] },
  { title:"Professionals", links:[["Stylist sign in","/sign-in?intent=stylist"],["Stylist workspace","/pro"],["Get started","/for-professionals"]] },
];

/** Mirrors Figma "Footer" (Breakpoint = Desktop | Tablet | Mobile). */
export function Footer() {
  return (
    <footer className="bg-canvas">
      <div className="mx-auto flex max-w-[1440px] flex-col gap-10 px-5 pb-8 pt-14 md:gap-14 md:px-8 md:pt-[72px] lg:px-20 lg:pt-24">
        <div className="flex flex-col gap-12 lg:flex-row lg:justify-between">
          <div className="flex w-full max-w-[420px] flex-col gap-4">
            <p className="text-2xl font-light tracking-[-0.015em] md:text-[28px]">Beauty, booked with confidence.</p>
          </div>
          <div className="grid grid-cols-2 gap-x-6 gap-y-8 md:grid-cols-3 md:gap-12 lg:flex lg:gap-20">
            {footerColumns.map((col) => (
              <div key={col.title} className="flex flex-col gap-3">
                <p className="type-overline text-ink-3">{col.title}</p>
                {col.links.map(([label, href]) => (
                  <Link key={label} href={href} className="text-[15px] hover:text-ink-2">{label}</Link>
                ))}
              </div>
            ))}
          </div>
        </div>

        <Brand />

        <div className="flex flex-col gap-3 border-t border-line pt-5 text-[13px] text-ink-2 md:flex-row md:justify-between">
          <p>© {new Date().getFullYear()} Favored.</p>
          <Link href="/booking-policies">Booking terms</Link>
        </div>
      </div>
    </footer>
  );
}
