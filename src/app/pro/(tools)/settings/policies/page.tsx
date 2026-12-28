import Link from "next/link";
import { PageHeading } from "@/components/favored/ui";
import { StylistPolicyEditor } from "@/components/stylist-policy-editor";
import { getOwnBusiness,requireIdentity } from "@/lib/session";

export default async function Policies({searchParams}:{searchParams:Promise<{service?:string}>}) {
  const {client}=await requireIdentity();
  const business=await getOwnBusiness();
  if (!business || business.status==="suspended") return <p>Booking policies are unavailable for this workspace.</p>;
  const services=await client.from("services").select("id,name").eq("business_id",business.id).order("name");
  const target=(await searchParams).service;
  const selected=services.data?.find(item=>item.id===target);
  const policy=await client.rpc("stylist_policy_workspace",{service:selected?.id??null});
  return <>
    <PageHeading title="Booking policies" description="Publish business defaults and exceptions for individual services."
      back={{href:"/pro/settings",label:"Profile settings"}} />
    <nav className="fv-tabs" aria-label="Policy scope">
      <Link href="/pro/settings/policies" aria-current={!selected ? "page" : undefined}>Business defaults</Link>
      {services.data?.map(item=><Link key={item.id} href={`?service=${item.id}`} aria-current={item.id===selected?.id ? "page" : undefined}>{item.name}</Link>)}
    </nav>
    <section className="fv-card fv-stack">
      <h2>{selected?.name??"Business defaults"}</h2>
      {policy.error ? <p role="status">The policy could not be loaded.</p> : <StylistPolicyEditor key={selected?.id??"business"} service={selected?.id??null} view={policy.data} />}
    </section>
  </>;
}
