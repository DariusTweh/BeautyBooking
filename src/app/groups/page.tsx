import Link from "next/link";
import { GroupsList } from "@/components/group-dashboard";
import { readGroup } from "@/lib/group-booking";

export const metadata = { title:"Your group bookings",robots:{index:false} };

export default async function YourGroups() {
  return <div className="wrap narrow page-space stack">
    <Link href="/account">← Your account</Link><h1>Your group bookings</h1>
    <GroupsList groups={await readGroup("list")}/>
  </div>;
}
