import type { Metadata } from "next";
import Link from "next/link";
import { MenuEditor } from "@/components/service-editor";
import { getOwnBusiness, requireIdentity } from "@/lib/session";

export const metadata: Metadata = { title: "Manage services" };

export default async function Services({ searchParams }: { searchParams: Promise<{ start?: string }> }) {
  const [{ client }, business, query] = await Promise.all([requireIdentity(), getOwnBusiness(), searchParams]);
  if (!business) return <><h1>Services</h1><Link className="button" href="/pro/setup">Set up your business</Link></>;
  const [services, addons] = await Promise.all([
    client.from("services").select("*").eq("business_id", business.id).order("created_at"),
    client.from("service_add_ons").select("*").eq("business_id", business.id).order("name"),
  ]);
  if (services.error || addons.error) throw new Error("Couldn't load your services.");
  return <>
    <header className="workspace-heading"><div><h1>Services</h1><p className="muted">Active services are available to request on your booking page.</p></div>
      {business.status === "draft" && <Link className="button secondary" href="/pro/setup">Resume setup</Link>}
    </header>
    <MenuEditor services={services.data} addons={addons.data} specialty={business.specialty}
      start={query.start === "import" ? "import" : "fresh"} />
  </>;
}
