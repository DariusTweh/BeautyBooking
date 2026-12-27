import Image from "next/image";
import { editorialPhotos, type EditorialPhoto } from "@/lib/editorial-photography";
import { Button } from "./Button";
import { Reveal, RevealImage } from "./Reveal";

/** Split CTA used at the bottom of most pages. */
export function CtaSection({ number, title = "Find your next appointment.", description = "Choose an independent professional, explore their menu, and choose an available time.", href = "/find", action = "Find a professional", image = editorialPhotos.community, secondaryAction }: {
  number?: string; title?: string; description?: string; href?: string; action?: string; image?: EditorialPhoto; secondaryAction?: { href: string; label: string };
}) {
  return (
    <section className="grid lg:grid-cols-2">
      <div className="relative h-[320px] overflow-hidden md:h-[480px] lg:h-auto lg:min-h-[720px]">
        <RevealImage className="absolute inset-0">
        <Image src={image.src} alt={image.alt} fill sizes="(min-width: 1024px) 50vw, 100vw" className="photo-grade object-cover" style={{ objectPosition: image.position }} />
        </RevealImage>
      </div>
      <div className="flex flex-col justify-center bg-inverse px-5 py-[72px] text-on-inverse md:px-8 md:py-24 lg:p-24">
        <Reveal className="flex flex-col gap-7">
        {number && <p className="flex items-center gap-2.5">
          <span className="text-[13px] text-on-inverse-3">({number})</span>
          <span className="type-overline text-on-inverse-2">Get started</span>
        </p>}
        <h2 className="text-[40px] font-light leading-[46px] tracking-[-0.035em] md:text-[52px] md:leading-[58px] lg:text-[64px] lg:leading-[68px]">{title}</h2>
        <p className="max-w-[440px] text-base leading-[26px] text-on-inverse-2">
          {description}
        </p>
        <Button type="inverse" href={href} className="w-full md:w-fit lg:w-full lg:justify-between lg:px-7">
          {action}
        </Button>
        {secondaryAction && <Button type="inverse-outline" href={secondaryAction.href} className="w-full md:w-fit">
          {secondaryAction.label}
        </Button>}
        </Reveal>
      </div>
    </section>
  );
}
