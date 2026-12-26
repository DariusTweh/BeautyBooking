import Image from "next/image";
import Link from "next/link";
import { UserRound } from "lucide-react";
import { Reveal } from "./Reveal";

export type Professional = {
  slug: string;
  name: string;
  professional_name: string;
  city: string;
  region: string;
  is_demo: boolean;
};

export function DoctorCard({ doctor, className, index = 0 }: { doctor: Professional; className?: string; index?: number }) {
  return <Reveal delay={(index % 4) * 0.08} className={className}>
    <Link href={`/p/${doctor.slug}`} className="group flex flex-col gap-3">
      <div className="relative grid aspect-[308/400] place-items-center overflow-hidden rounded-sm bg-muted">
        {doctor.is_demo ? <Image src="/braids-editorial.jpg" alt="" fill
          sizes="(min-width: 1024px) 308px, (min-width: 768px) 50vw, 240px"
          className="photo-grade-portrait object-cover transition-transform duration-500 group-hover:scale-[1.03]" />
          : <UserRound size={48} strokeWidth={1} className="text-ink-2" aria-hidden="true" />}
      </div>
      <h3 className="text-xl leading-7 tracking-[-0.01em]">{doctor.professional_name}</h3>
      <p className="text-sm text-ink-2">{doctor.name} · {doctor.city}, {doctor.region}{doctor.is_demo ? " · Demo profile" : ""}</p>
    </Link>
  </Reveal>;
}
