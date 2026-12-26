import Link from "next/link";
import { Container } from "./Section";
import { cn } from "./cn";
import { Reveal } from "./Reveal";
import { SplitText } from "./SplitText";

export type Crumb = { label: string; href?: string };

export function Breadcrumb({ items, className }: { items: Crumb[]; className?: string }) {
  return (
    <nav aria-label="Breadcrumb" className={className}>
      <ol className="flex flex-wrap items-center gap-2 text-[13px] text-ink-3">
        {items.map((c, i) => (
          <li key={c.label} className="flex items-center gap-2">
            {c.href ? <Link href={c.href} className="hover:text-ink">{c.label}</Link> : <span aria-current="page" className="text-ink">{c.label}</span>}
            {i < items.length - 1 && <span aria-hidden>/</span>}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** Inner-page hero: breadcrumb · page title · intro + optional meta stats or actions. */
export function PageHero({
  crumbs,
  title,
  description,
  meta,
  actions,
  className,
}: {
  crumbs: Crumb[];
  title: React.ReactNode;
  description: string;
  meta?: [string, string][];
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("pb-10 pt-10 md:pb-16 md:pt-14 lg:pt-[72px]", className)}>
      <Container className="flex flex-col gap-5 md:gap-7">
        <Reveal onLoad y={10}><Breadcrumb items={crumbs} /></Reveal>
        {typeof title === "string" ? <SplitText as="h1" className="type-page" text={title} onLoad delay={0.05} /> : <h1 className="type-page">{title}</h1>}
        <Reveal onLoad delay={0.35} className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between lg:gap-10">
          <p className="max-w-[560px] text-base leading-[26px] text-ink-2 md:text-[17px] md:leading-7">{description}</p>
          {meta && (
            <dl className="flex gap-6 md:gap-10">
              {meta.map(([k, v]) => (
                <div key={k} className="flex flex-col gap-1">
                  <dt className="type-overline-sm text-ink-3">{k}</dt>
                  <dd className="text-xl font-light tracking-[-0.01em] md:text-2xl">{v}</dd>
                </div>
              ))}
            </dl>
          )}
          {actions && <div className="flex flex-wrap items-center gap-5">{actions}</div>}
        </Reveal>
      </Container>
    </section>
  );
}
