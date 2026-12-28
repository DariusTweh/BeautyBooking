import { publicClient } from "@/lib/supabase";
import { guidanceLines } from "@/lib/booking-guidance";
import Image from "next/image";
import { notFound } from "next/navigation";
import { Button } from "@/components/aveeya/Button";
import { CustomerPage } from "@/components/aveeya/CustomerPage";
import { Breadcrumb } from "@/components/aveeya/PageHero";
import { Container, Section, SectionHeader } from "@/components/aveeya/Section";
import { illustrationForService } from "@/lib/beauty-catalog";
import { bookingAddOns } from "@/lib/booking-add-ons";
import { publicProfile, publicServices } from "@/lib/directory";
import { duration, money } from "@/lib/format";
import { quoteAddOnPrefix } from "@/lib/service-templates";

export default async function ServiceDetail({ params }: { params: Promise<{ slug: string; serviceId: string }> }) {
  const { slug, serviceId } = await params;
  const profile = await publicProfile(slug);
  const service = (await publicServices(slug)).find(item => item.id === serviceId);
  if (!service) notFound();
  const policy=await publicClient().rpc("published_stylist_policy",{profile_slug:slug,service:service.id});
  const policies=guidanceLines(policy.data);
  const photo = illustrationForService(service.name, service.description);
  const extras = bookingAddOns(service.description);
  const description = service.description.split(" · ").filter(part => !part.startsWith(quoteAddOnPrefix)).join(" · ");
  const bookingPath = `/book/${slug}?service=${service.id}`;
  const facts = [["Duration", duration(service.duration_minutes)], ["Listed price", money(service.labor_cents + service.materials_cents)]];

  return <CustomerPage bookingPath={bookingPath} location={`${profile.city}, ${profile.region}`}>
    <section className="pb-[72px] pt-8 md:pb-24 md:pt-14 lg:pb-[120px]">
      <Container className="flex flex-col gap-6 md:gap-10">
        <Breadcrumb items={[{ label: "Home", href: "/" }, { label: "Services", href: "/services" },
          { label: profile.name, href: `/p/${slug}` }, { label: service.name }]} />
        <div className="grid items-center gap-8 lg:grid-cols-[1fr_620px] lg:gap-16">
          <div className="flex flex-col gap-5 md:gap-7">
            <p className="type-overline text-accent">{profile.name}</p>
            <h1 className="type-page">{service.name}</h1>
            {!!policies.length && <section><h2 className="type-overline">Booking policies</h2><ul>{policies.map(line=><li key={line}>{line}</li>)}</ul></section>}
            {description && <p className="max-w-[560px] text-base leading-[26px] text-ink-2 md:text-[17px] md:leading-7">{description}</p>}
            <dl className="grid max-w-[560px] grid-cols-2 border-t border-line">
              {facts.map(([label, value]) => <div key={label} className="flex flex-col gap-1 pr-3 pt-[18px]">
                <dt className="type-overline-sm text-ink-2">{label}</dt><dd className="text-lg md:text-xl">{value}</dd>
              </div>)}
            </dl>
            <div className="flex flex-wrap items-center gap-6 pt-2">
              <Button href={bookingPath}>Request this service</Button>
              <Button type="link" href={`/p/${slug}`}>View professional</Button>
            </div>
          </div>
          {photo && <div className="relative h-[380px] overflow-hidden rounded-sm md:h-[520px] lg:h-[700px]">
            <Image src={photo.src} alt={photo.alt} fill sizes="(min-width: 1024px) 620px, (min-width: 768px) calc(100vw - 64px), calc(100vw - 40px)"
              className="photo-grade object-cover" style={{ objectPosition: photo.position }} />
          </div>}
        </div>
      </Container>
    </section>
    {extras.length > 0 && <Section tone="subtle">
      <div className="flex flex-col gap-6 md:gap-10">
        <SectionHeader label="Service options" title="Available add-ons"
          description="Choose any of these during booking. Your professional will confirm the final price and duration in the quote." />
        <ul className="flex flex-wrap gap-2.5">{extras.map(extra => <li key={extra.id} className="rounded-full bg-canvas px-[18px] py-3 text-[15px]">{extra.name}</li>)}</ul>
      </div>
    </Section>}
  </CustomerPage>;
}
