import { GroupsList } from "@/components/group-dashboard";
import { readGroup } from "@/lib/group-booking";

export const metadata = { title:"Professional group bookings",robots:{index:false} };

export default async function ProfessionalGroups() {
  return <><h1>Group bookings</h1><GroupsList groups={await readGroup("professional")}/></>;
}
