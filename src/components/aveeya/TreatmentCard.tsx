import Image from "next/image";
import Link from "next/link";
import type { EditorialPhoto } from "@/lib/editorial-photography";
import { Reveal } from "./Reveal";
import { cn } from "./cn";
export type Treatment = {
  href: string;
  name: string;
  category: string;
  duration?: string;
  price?: string;
  image: EditorialPhoto | null;
};

/** Mirrors Figma "Treatment Card" (props: Category, Name, Price · Size L/S). */
export function TreatmentCard({ treatment, size = "L", imageClassName, index = 0, sizes = "(min-width: 1440px) 416px, (min-width: 1024px) calc((100vw - 192px) / 3), (min-width: 768px) calc((100vw - 80px) / 2), calc(100vw - 40px)" }: { treatment: Treatment; size?: "L" | "S"; imageClassName?: string; index?: number; sizes?: string }) {
  const { href, name, category, duration, price, image } = treatment;
  return (
    <Reveal delay={(index % 4) * 0.08}>
    <Link href={href} className="group flex flex-col gap-3.5">
      <div className={cn("relative overflow-hidden rounded-sm bg-muted", size === "L" ? "aspect-[416/500]" : "aspect-[350/300]", imageClassName)}>
        {image && <Image
          src={image.src}
          alt={image.alt}
          style={{ objectPosition: image.position }}
          fill
          sizes={sizes}
          className={"photo-grade object-cover transition-transform duration-500 group-hover:scale-[1.03]"}
        />}
      </div>
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <span className="type-overline-sm text-ink-3">{category}{duration && ` · ${duration}`}</span>
          <h3 className={cn("tracking-[-0.01em]", size === "L" ? "text-[22px] leading-[30px]" : "text-xl leading-7")}>{name}</h3>
        </div>
        <span className="pt-0.5 text-sm text-ink-2">{price}</span>
      </div>
    </Link>
    </Reveal>
  );
}
