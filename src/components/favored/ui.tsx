import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";

type Variant = "primary" | "primary-icon" | "secondary" | "link";

export function AveeyaAction({ href, variant = "primary", children }: {
  href: string;
  variant?: Variant;
  children: React.ReactNode;
}) {
  return <Link href={href} className={`fv-action fv-action--${variant}`}>
    <span>{children}</span>
    {variant === "primary-icon" && <span className="fv-action-icon"><ArrowUpRight size={14} aria-hidden /></span>}
    {variant === "link" && <ArrowUpRight size={14} aria-hidden />}
  </Link>;
}

export function FavoredWordmark({ home = false }: { home?: boolean }) {
  return <Link href={home ? "/" : "/pro"} className="fv-wordmark" aria-label={home ? "Favored home" : "Favored workspace"}>
    <span><Image src="/brand/favored-wordmark.png" alt="" width={2048} height={2048} sizes="145px" loading="eager" /></span>
  </Link>;
}

export function SectionHeading({ title, href, link, id }: { title: string; href?: string; link?: string; id?: string }) {
  return <header className="fv-section-heading">
    <h2 id={id}>{title}</h2>
    {href && link && <AveeyaAction href={href} variant="link">{link}</AveeyaAction>}
  </header>;
}

export function PageHeading({ title, description, actions, back }: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  back?: { href: string; label: string };
}) {
  return <header className="fv-page-heading">
    <div className="fv-stack">
      {back && <Link href={back.href} className="fv-back-link">← {back.label}</Link>}
      <h1>{title}</h1>
      {description && <p className="fv-muted">{description}</p>}
    </div>
    {actions && <div className="fv-actions">{actions}</div>}
  </header>;
}

export function EmptyState({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return <div className="fv-empty fv-empty-panel"><p>{children}</p>{action}</div>;
}
