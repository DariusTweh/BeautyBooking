import { AveeyaAction, PageHeading } from "@/components/favored/ui";
import type { Metadata } from "next";
import { MenuEditor } from "@/components/service-editor";
import { getOwnBusiness, requireIdentity } from "@/lib/session";

export const metadata: Metadata = { title: "Manage services" };

export default async function Services({ searchParams }: { searchParams: Promise<{ start?: string }> }) {
  const [{ client }, business, query] = await Promise.all([requireIdentity(), getOwnBusiness(), searchParams]);
  if (!business) return <><h1>Services</h1><AveeyaAction href="/pro/setup">Set up your business</AveeyaAction></>;
  const [services, addons] = await Promise.all([
    client.from("services").select("*").eq("business_id", business.id).order("display_order", { nullsFirst: false }).order("created_at").order("id"),
    client.from("service_add_ons").select("*").eq("business_id", business.id).order("name"),
  ]);
  if (services.error || addons.error) throw new Error("Couldn't load your services.");
  return <>
    <PageHeading title="Services" description="Manage your menu, prices, and what clients need to know before booking."
      actions={<>{business.status === "draft" && <AveeyaAction variant="secondary" href="/pro/setup">Resume setup</AveeyaAction>}
        <AveeyaAction variant="primary-icon" href="#add-service">Add service</AveeyaAction></>} />
    <MenuEditor services={services.data} addons={addons.data} specialty={business.specialty}
      start={query.start === "import" ? "import" : "fresh"} />
  </>;
}
