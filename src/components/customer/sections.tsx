// Adapted from the licensed Aveeya src/components/ui/Section.tsx and PageHero.tsx.
import Link from "next/link";
import type { ReactNode } from "react";
import styles from "./customer.module.css";

export function Container({ className = "", children }: { className?: string; children: ReactNode }) {
  return <div className={`${styles.container} ${className}`}>{children}</div>;
}

export function Section({ id, tone = "default", children }: {
  id?: string; tone?: "default" | "subtle" | "inverse"; children: ReactNode;
}) {
  return <section id={id} className={styles.section} data-tone={tone}><Container>{children}</Container></section>;
}

export function SectionHeader({ label, title, description, aside }: {
  label?: string; title: ReactNode; description?: string; aside?: ReactNode;
}) {
  return <div className={styles.sectionHeader}>
    <div>
      {label && <p className="eyebrow">{label}</p>}
      <h2>{title}</h2>
    </div>
    {description && <p>{description}</p>}
    {aside}
  </div>;
}

export function PageHero({ title, description, back, children }: {
  title: ReactNode; description?: string; back?: { label: string; href: string }; children?: ReactNode;
}) {
  return <section className={styles.pageHero}>
    {back && <nav aria-label="Breadcrumb"><Link className={styles.textLink} href={back.href}>← {back.label}</Link></nav>}
    <h1>{title}</h1>
    {description && <p>{description}</p>}
    {children}
  </section>;
}
