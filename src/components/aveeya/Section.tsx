import { cn } from "./cn";
import { Reveal } from "./Reveal";

/** Page width container: 20px (mobile) · 32px (tablet) · 80px (desktop) side padding, 1440px max. */
export function Container({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn("mx-auto w-full max-w-[1440px] px-5 md:px-8 lg:px-20", className)}>{children}</div>;
}

/** Vertical rhythm for page sections (72 · 96 · 140). */
export function Section({
  id,
  tone = "default",
  className,
  children,
}: {
  id?: string;
  tone?: "default" | "subtle" | "inverse";
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      className={cn(
        "py-[72px] md:py-24 lg:py-[140px]",
        tone === "subtle" && "bg-subtle",
        tone === "inverse" && "bg-inverse text-on-inverse",
        className,
      )}
    >
      <Container>{children}</Container>
    </section>
  );
}

/** Mirrors the Figma "Section Label" component: "(01) OUR PHILOSOPHY". */
export function SectionLabel({ number, children, inverse }: { number?: string; children: React.ReactNode; inverse?: boolean }) {
  return (
    <p className="flex items-center gap-2.5">
      {number && <span className={cn("text-[13px]", inverse ? "text-on-inverse-3" : "text-ink-3")}>({number})</span>}
      <span className={cn("type-overline", inverse ? "text-on-inverse-2" : "text-accent")}>{children}</span>
    </p>
  );
}

/** Label + headline (+ optional description on the right on desktop). */
export function SectionHeader({
  number,
  label,
  title,
  description,
  aside,
  className,
}: {
  number?: string;
  label?: string;
  title: React.ReactNode;
  description?: string;
  aside?: React.ReactNode;
  className?: string;
}) {
  return (
    <Reveal className={cn("flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between lg:gap-10", className)}>
      <div className="flex max-w-[720px] flex-col gap-4">
        {label && <SectionLabel number={number}>{label}</SectionLabel>}
        <h2 className="type-h1 text-balance">{title}</h2>
      </div>
      {description && <p className="max-w-[380px] text-base leading-[26px] text-ink-2">{description}</p>}
      {aside}
    </Reveal>
  );
}
