import { AveeyaAction, EmptyState as FavoredEmptyState, PageHeading } from "@/components/favored/ui";
import type { ReactNode } from "react";
import { WorkspaceIcon } from "./icon";

export function WorkspaceHeading({ title, description, eyebrow, children }: {
  title: string; description?: string; eyebrow?: string; children?: ReactNode;
}) {
  return <>{eyebrow && <p className="fv-kicker">{eyebrow}</p>}<PageHeading title={title} description={description} actions={children} /></>;
}

export function WorkspacePanel({ title, action, children, className = "" }: {
  title: string; action?: ReactNode; children: ReactNode; className?: string;
}) {
  return <section className={`fv-card fv-stack ${className}`}>
    <div className="fv-section-heading"><h2>{title}</h2>{action}</div>
    {children}
  </section>;
}

export function EmptyState({ title, description }: {
  title: string; description: string; icon?: Parameters<typeof WorkspaceIcon>[0]["name"];
}) {
  return <FavoredEmptyState><strong>{title}</strong><br />{description}</FavoredEmptyState>;
}

export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return <AveeyaAction variant="link" href={href}>{children}</AveeyaAction>;
}

export function Metric({ label, value, note, icon }: {
  label: string; value: string | number; note: string; icon: Parameters<typeof WorkspaceIcon>[0]["name"];
}) {
  return <div className="fv-stack">
    <div><span className="fv-metric-icon"><WorkspaceIcon name={icon} /></span><span>{label}</span></div>
    <strong className="fv-metric-value">{value}</strong><small>{note}</small>
  </div>;
}
