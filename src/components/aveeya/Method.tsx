"use client";

import Image from "next/image";
import { editorialPhotos } from "@/lib/editorial-photography";
import { useState } from "react";
import { Minus, Plus } from "lucide-react";
import { Button } from "./Button";
import { SectionLabel } from "./Section";
import { cn } from "./cn";
import { Reveal, RevealImage } from "./Reveal";

const steps = [
  { title: "Choose your professional and service", body: "Use a booking link from your professional or search by name. Choose a service and tell them what you need." },
  { title: "Review the price, time and terms", body: "For booking requests, your professional reviews the details and sends a quote. Read the price, deposit and cancellation terms before accepting." },
  { title: "Pay any required deposit", body: "Review the full breakdown before checkout. A deposit counts toward the service price. Check the appointment page for confirmation once any required payment is verified." },
  { title: "Manage your appointment", body: "Find your agreement, payment status and available options for changes or support in your account." },
];

export function Method() {
  const [open, setOpen] = useState(0);
  return (
    <section className="grid lg:grid-cols-2">
      <div className="relative h-[280px] overflow-hidden md:h-[380px] lg:h-auto lg:min-h-[620px]">
        <RevealImage className="absolute inset-0">
        <Image src={editorialPhotos.booking.src} alt={editorialPhotos.booking.alt} fill sizes="(min-width: 1024px) 50vw, 100vw" className="photo-grade object-cover" style={{ objectPosition: editorialPhotos.booking.position }} />
        </RevealImage>
      </div>
      <div className="flex flex-col justify-center gap-7 px-5 py-14 md:gap-10 md:px-8 md:py-24 lg:px-20 lg:py-20 lg:pl-24">
        <Reveal className="flex flex-col gap-4">
          <SectionLabel>How it works</SectionLabel>
          <h2 className="type-h1">From service to appointment.</h2>
        </Reveal>
        <Reveal delay={0.15}>
        <ol>
          {steps.map((s, i) => (
            <li key={s.title} className={cn("border-t border-line", i === steps.length - 1 && "border-b")}>
              <button type="button" aria-expanded={open === i} onClick={() => setOpen(open === i ? -1 : i)} className="flex w-full items-center gap-4 py-5 text-left lg:gap-5 lg:py-6">
                <span className="text-[13px] text-accent">0{i + 1}</span>
                <span className={cn("flex-1 text-2xl tracking-[-0.01em]", open === i ? "font-normal text-ink" : "font-light text-ink-2")}>{s.title}</span>
                {open === i ? <Minus size={16} /> : <Plus size={16} className="text-ink-3" />}
              </button>
              {open === i && <p className="max-w-[460px] pb-6 pl-[34px] text-[15px] leading-6 text-ink-2 lg:pl-[38px]">{s.body}</p>}
            </li>
          ))}
        </ol>
        </Reveal>
        <div className="flex flex-wrap items-center gap-6">
          <Button href="/find">Find a professional</Button>
          <Button type="link" href="/pricing">How pricing works</Button>
        </div>
      </div>
    </section>
  );
}
