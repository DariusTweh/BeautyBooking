import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Button } from "./Button";
import { Container } from "./Section";
import { Reveal, RevealImage } from "./Reveal";
import { editorialPhotos } from "@/lib/editorial-photography";
import { SplitText } from "./SplitText";

const gallery = [
  { slug: "hair", name: "Hair & braids", image: editorialPhotos.heroBraids },
  { slug: "nails", name: "Nails", image: editorialPhotos.heroNails },
  { slug: "lashes", name: "Lashes", image: editorialPhotos.heroLashes },
];
const spec = [
  ["Services", "Independent beauty"],
  ["Availability", "Set by your professional"],
  ["Booking", "Request a time"],
  ["Price", "Review your quote first"],
];

function Caption({ n, label }: { n: string; label: string }) {
  return (
    <span className="flex items-center justify-between">
      <span className="flex items-center gap-2.5">
        <span className="text-[13px] text-ink-3">{n}</span>
        <span className="text-sm font-medium">{label}</span>
      </span>
      <ArrowUpRight size={14} className="text-ink-2" />
    </span>
  );
}

export function Hero() {
  return (
    <>
      <section className="pt-12 md:pt-[72px] lg:pt-24">
        <Container className="flex flex-col gap-7 md:gap-10 lg:gap-14">
          <div className="flex flex-col gap-7 lg:flex-row lg:items-end lg:justify-between">
            <div className="flex flex-col gap-7">
              <Reveal onLoad y={12}><p className="type-overline text-accent">Independent beauty booking</p></Reveal>
              <SplitText as="h1" className="type-display" text={"Your style.\nBook your way."} onLoad delay={0.1} />
            </div>
            <Reveal onLoad delay={0.45} className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between lg:max-w-[340px] lg:flex-col lg:items-start lg:pb-3">
              <p className="max-w-[340px] text-base leading-[26px] text-ink-2 md:text-[17px] md:leading-7">Discover independent beauty professionals, explore their services, and request a time that works for you.</p>
              <div className="flex flex-wrap items-center gap-6">
                <Button href="/find">Find a professional</Button>
                <Button type="link" href="/services">Browse services</Button>
              </div>
            </Reveal>
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-[2fr_1fr_1fr] lg:gap-4">
            {gallery.map((g, i) => (
              <Link key={g.slug} href={`/services/${g.slug}`} className={i === 0 ? "col-span-2 flex flex-col gap-2.5 lg:col-span-1 lg:gap-3.5" : "flex flex-col gap-2.5 lg:gap-3.5"}>
                <div className={i === 0 ? "relative h-[400px] overflow-hidden rounded-sm md:h-[460px] lg:h-[560px]" : "relative h-[220px] overflow-hidden rounded-sm md:h-[320px] lg:h-[560px]"}>
                  <RevealImage onLoad delay={0.35 + i * 0.12} className="absolute inset-0">
                  <Image
                    src={g.image.src}
                    alt={g.image.alt}
                    fill
                    loading={i === 0 ? "eager" : "lazy"}
                    fetchPriority={i === 0 ? "high" : undefined}
                    sizes={i === 0
                      ? "(min-width: 1440px) 624px, (min-width: 1024px) calc((100vw - 192px) / 2), (min-width: 768px) calc(100vw - 64px), calc(100vw - 40px)"
                      : "(min-width: 1440px) 312px, (min-width: 1024px) calc((100vw - 192px) / 4), (min-width: 768px) calc((100vw - 76px) / 2), calc((100vw - 52px) / 2)"}
                    className="photo-grade object-cover"
                    style={{ objectPosition: g.image.position }}
                  />
                  </RevealImage>
                </div>
                <span className="hidden md:block"><Caption n={`0${i + 1}`} label={g.name} /></span>
                <span className="md:hidden"><Caption n={`0${i + 1}`} label={g.name} /></span>
              </Link>
            ))}
          </div>
        </Container>
      </section>

      <Container>
        <Reveal>
        <dl className="grid grid-cols-2 border-b border-line py-8 md:py-12 lg:grid-cols-4">
          {spec.map(([k, v], i) => (
            <div key={k} className={["flex flex-col gap-1.5 py-4 lg:py-0", i % 2 ? "border-l border-line pl-4" : "pr-4", i >= 2 ? "border-t border-line lg:border-t-0" : "", i > 0 ? "lg:border-l lg:pl-6" : "", i === 2 ? "lg:pl-6" : ""].join(" ")}>
              <dt className="type-overline-sm text-ink-3 lg:type-overline">{k}</dt>
              <dd className="text-[15px] md:text-[17px]">{v}</dd>
            </div>
          ))}
        </dl>
        </Reveal>
      </Container>
    </>
  );
}
