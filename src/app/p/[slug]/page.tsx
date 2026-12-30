import { balanceMethodText, defaultBalanceMethods } from "@/lib/appointment-invoice";
import { toggleFavoriteStylist } from "@/app/favorite-actions";
import { guidanceLines } from "@/lib/booking-guidance";
import { sandboxInstantTerms } from "@/lib/stripe-sandbox/instant-terms";
import { bookingTime, addDays, localDate } from "@/lib/booking-format";
import { publicClient } from "@/lib/supabase";
import Image from "next/image";
import Link from "next/link";
import { randomUUID } from "node:crypto";
import { UserRound } from "lucide-react";
import { publicProfile, publicSalonLocation, publicServices } from "@/lib/directory";
import { categoryForService, illustrationForService } from "@/lib/beauty-catalog";
import { duration, money } from "@/lib/format";
import { getIdentity } from "@/lib/session";
import { publicTrust } from "@/lib/trust";
import { PublicTrustPanel, TrustText } from "@/components/trust-panels";
import { TrustForm } from "@/components/trust-form";
import { Button } from "@/components/aveeya/Button";
import { CustomerPage } from "@/components/aveeya/CustomerPage";
import { Breadcrumb } from "@/components/aveeya/PageHero";
import { Container, Section, SectionHeader, SectionLabel } from "@/components/aveeya/Section";
import { ShareLink } from "@/components/workspace/share-link";
import { TreatmentCard } from "@/components/aveeya/TreatmentCard";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const profile = await publicProfile((await params).slug);
  return { title: profile.name, robots: profile.is_demo ? { index: false } : undefined };
}

export default async function Profile({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const profile = await publicProfile(slug);
  const [services, trust, identity, salonAddress] = await Promise.all([publicServices(slug), publicTrust(slug), getIdentity(), publicSalonLocation(slug)]);
  const favorite = identity.userId ? (await identity.client.rpc("customer_favorite_stylists")).data?.some(item=>item.slug===slug) : false;
  const client = publicClient();
  const instantServices = new Set((await Promise.all(services.filter(service=>service.booking_mode==="instant")
    .map(async service=>await sandboxInstantTerms(slug,service.id) ? service.id : null))).filter(Boolean));
  const defaultPolicy=guidanceLines((await client.rpc("published_stylist_policy",{profile_slug:slug,service:null})).data);
  const first = services[0];
  const { data: menu } = await client.rpc("booking_menu",{wanted_slug:slug,private_link:false});
  const timezone = menu?.[0]?.timezone;
  const today = timezone ? localDate(new Date(),timezone) : "";
  const slotDays = first && timezone ? await Promise.all([0,1,2,3,4,5,6].map(offset=>client.rpc("booking_slots",{
    wanted_slug:slug,wanted_service:first.id,local_day:addDays(today,offset),private_link:false,
  }))) : [];
  const available = slotDays.flatMap(result=>result.data ?? []).slice(0,3);
  const location = `${profile.city}, ${profile.region}`;
  const bookingPath = services.length ? `/book/${slug}` : "/find";
  const { data: methods } = await client.rpc("favored_balance_methods", { wanted_slug: slug });
  const facts = [["Studio", profile.name], ["Location", location], ...(services.length ? [["Remaining balance", balanceMethodText(methods ?? defaultBalanceMethods)]] : []), ...(salonAddress ? [["Salon address", salonAddress]] : [])];

  return <CustomerPage bookingPath={bookingPath} location={location}>
    <section className="pb-[72px] pt-8 md:pb-24 md:pt-14 lg:pb-[120px]">
      <Container className="flex flex-col gap-6 md:gap-10">
        <Breadcrumb items={[{ label: "Home", href: "/" }, { label: "Professionals", href: "/find" }, { label: profile.name }]} />
        <div className="grid gap-8 lg:grid-cols-[520px_1fr] lg:gap-20">
          <div className={profile.is_demo
            ? "relative grid h-[420px] place-items-center overflow-hidden rounded-sm bg-muted md:h-[560px] lg:h-[640px]"
            : "grid size-24 place-items-center rounded-full bg-muted lg:h-80 lg:w-full lg:rounded-sm"}>
            {profile.is_demo ? <Image src="/braids-editorial.jpg" alt="" fill sizes="(min-width: 1024px) 520px, 100vw"
              className="photo-grade-portrait object-cover object-top" />
              : <UserRound size={48} strokeWidth={1} className="text-ink-2" aria-hidden="true" />}
          </div>
          <div className="flex flex-col gap-5 md:gap-7">
            <p className="type-overline text-accent">{profile.is_demo ? "Demo profile" : "Independent beauty professional"}</p>
            <h1 className="type-page">{profile.professional_name}</h1>
            {profile.bio && <p className="text-xl font-light leading-[30px] tracking-[-0.01em] md:text-2xl md:leading-[34px]">{profile.bio}</p>}
            <dl className="border-b border-line">{facts.map(([label, value]) => <div key={label} className="flex justify-between gap-4 border-t border-line py-3.5">
              <dt className="type-overline-sm text-ink-2">{label}</dt><dd className="text-right text-[15px]">{value}</dd>
            </div>)}</dl>
            {first && timezone && available.length > 0 && <div className="flex flex-col gap-3">
              <p className="text-sm font-medium">Upcoming times for {first.name}</p>
              <div className="flex flex-wrap gap-2">{available.map(({starts_at})=><Button type="secondary" key={starts_at}
                href={`/book/${slug}?step=options&service=${first.id}&date=${localDate(new Date(starts_at),timezone)}`}>{bookingTime(starts_at,timezone)}</Button>)}</div>
            </div>}
            {services.length > 0 && <div className="flex flex-wrap items-center gap-6 pt-2">
              <Button href={bookingPath}>Book with {profile.professional_name}</Button>
              <Button type="link" href="#service-menu">View services</Button>
              <Button type="secondary" href={`/groups/new/${slug}`}>Request group booking</Button>
              <ShareLink path={`/p/${slug}`} label="Copy profile link" />
              {identity.userId && <form action={toggleFavoriteStylist.bind(null,slug,!favorite)}>
                <button type="submit" className="fv-action fv-action--secondary">{favorite ? "Remove favorite" : "Save favorite"}</button>
              </form>}
            </div>}
          </div>
        </div>
      </Container>
    </section>
    <Section id="service-menu" tone="subtle" className="scroll-mt-36">
      <div className="flex flex-col gap-6 md:gap-10">
        <SectionHeader number="01" label="Services" title={`Book with ${profile.professional_name}.`} />
        {services.length ? <div className="grid gap-x-4 gap-y-8 md:grid-cols-2 lg:grid-cols-3">
          {services.map((service, index) => {
            const category = categoryForService(service.name, service.description);
            return <TreatmentCard key={service.id} index={index} treatment={{
              href: `/p/${slug}/services/${service.id}`, name: service.name, category: [category?.name ?? "Service",instantServices.has(service.id) ? "Instant booking · sandbox" : service.booking_mode==="instant" ? "Instant checkout unavailable" : "Approval required"].join(" · "),
              image: illustrationForService(service.name, service.description), duration: duration(service.duration_minutes), price: money(service.labor_cents + service.materials_cents),
            }} />;
          })}
        </div> : <p>This professional has no bookable services.</p>}
      </div>
    </Section>
    <Section>
      <div className="flex flex-col gap-6">
        <SectionLabel>Profile information</SectionLabel>
        {!!defaultPolicy.length && <section><h2>Booking policies</h2><ul>{defaultPolicy.map(line=><li key={line}>{line}</li>)}</ul></section>}
        <PublicTrustPanel profile={trust} />
        <details className="rounded-md border border-line p-5"><summary>Report impersonation</summary>
          {identity.userId ? <TrustForm command="impersonation" target={slug} operation={randomUUID()} submit="Send impersonation report">
            <TrustText label="What makes this profile look like impersonation?" />
          </TrustForm> : <Link className="underline" href="/sign-in">Sign in to report a profile</Link>}
        </details>
      </div>
    </Section>
  </CustomerPage>;
}
