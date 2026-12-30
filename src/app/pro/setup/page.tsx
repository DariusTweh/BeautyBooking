import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { StylistSetupForm } from "@/components/stylist-setup-form";
import { getOwnBusiness } from "@/lib/session";

export const metadata: Metadata = { title: "Set up your stylist workspace" };

export default async function StylistSetup() {
  if (await getOwnBusiness()) redirect("/pro");

  return <section className="panel stack">
    <h1>Set up your stylist workspace</h1>
    <p>Tell us what you offer and where you work. Your city and time zone help you set up your calendar. Your workspace starts as a private draft.</p>
    <StylistSetupForm timezones={["UTC", ...Intl.supportedValuesOf("timeZone")]} />
  </section>;
}
