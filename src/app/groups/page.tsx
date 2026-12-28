import { PageHeading } from "@/components/favored/ui";
import { GroupsList } from "@/components/group-dashboard";
import { readGroup } from "@/lib/group-booking";

export const metadata = { title:"Your group bookings",robots:{index:false} };

export default async function YourGroups() {
  return <div className="fv-stack">
    <PageHeading title="Your group bookings" back={{ href: "/account", label: "Your account" }} />
    <GroupsList groups={await readGroup("list")}/>
  </div>;
}
