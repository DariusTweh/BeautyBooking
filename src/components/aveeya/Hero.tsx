import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight, Check } from "lucide-react";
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

export function Hero() {
  return (
    <section className="pt-8 md:pt-12 lg:pt-16">
      <Container className="flex flex-col gap-6 md:gap-8 lg:gap-10">
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] lg:items-end lg:gap-12">
          <div className="flex flex-col gap-3">
            <Reveal onLoad y={12}><p className="type-overline text-accent">For clients and independent beauty professionals</p></Reveal>
            <SplitText as="h1" className="type-page" text={"Beauty, booked\nwith confidence."} onLoad delay={0.1} />
          </div>
          <Reveal onLoad delay={0.2} className="flex flex-col gap-4">
            <p className="max-w-[46ch] text-base leading-6 text-ink-2 md:text-[17px] md:leading-7">Book a beauty appointment or run your independent beauty business with Favored. See prices and terms up front, handle deposits in one place, and keep a record of every booking.</p>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
              <Button href="/find">Find your professional</Button>
              <Button type="link" href="/for-professionals" className="min-h-11">Grow your beauty business</Button>
            </div>
          </Reveal>
        </div>
        <ul className="flex flex-wrap gap-x-5 gap-y-2 border-y border-line py-3 text-sm text-ink-2 md:gap-x-8">
          {["Secure deposits", "Clear booking terms", "$0 mandatory stylist subscription"].map(benefit =>
            <li key={benefit} className="flex items-center gap-2"><Check size={15} aria-hidden className="text-accent" />{benefit}</li>
          )}
        </ul>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-[2fr_1fr_1fr] lg:gap-4">
          {gallery.map((g, i) => (
            <Link key={g.slug} href={`/services/${g.slug}`} className={i === 0 ? "col-span-2 flex flex-col gap-2.5 lg:col-span-1 lg:gap-3.5" : "flex flex-col gap-2.5 lg:gap-3.5"}>
              <div className={i === 0 ? "relative h-[270px] overflow-hidden rounded-sm md:h-[370px] lg:h-[455px]" : "relative h-[155px] overflow-hidden rounded-sm md:h-[255px] lg:h-[455px]"}>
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
              <span className="flex items-center justify-between gap-2 text-sm font-medium">
                {g.name}<ArrowUpRight size={14} aria-hidden className="shrink-0 text-ink-2" />
              </span>
            </Link>
          ))}
        </div>
      </Container>
    </section>
  );
}
