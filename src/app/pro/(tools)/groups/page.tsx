import { GroupsList } from "@/components/group-dashboard";
import { readGroup } from "@/lib/group-booking";
import { PageHeading } from "@/components/favored/ui";

export const metadata = { title:"Professional group bookings",robots:{index:false} };

export default async function ProfessionalGroups() {
  return <><PageHeading title="Group bookings"/><GroupsList groups={await readGroup("professional")} professional/></>;
}
