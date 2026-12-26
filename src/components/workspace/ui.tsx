import Link from "next/link";
import type { ReactNode } from "react";
import { WorkspaceIcon } from "./icon";

export function WorkspaceHeading({ title, description, eyebrow, children }: {
  title: string; description?: string; eyebrow?: string; children?: ReactNode;
}) {
  return <div className="ws-heading">
    <div>
      {eyebrow && <p className="eyebrow">{eyebrow}</p>}
      <h1>{title}</h1>
      {description && <p className="muted">{description}</p>}
    </div>
    {children && <div className="actions">{children}</div>}
  </div>;
}

export function WorkspacePanel({ title, action, children, className = "" }: {
  title: string; action?: ReactNode; children: ReactNode; className?: string;
}) {
  return <section className={`panel stack ws-panel ${className}`}>
    <div className="ws-panel-heading"><h2>{title}</h2>{action}</div>
    {children}
  </section>;
}

export function EmptyState({ title, description, icon = "calendar" }: {
  title: string; description: string; icon?: Parameters<typeof WorkspaceIcon>[0]["name"];
}) {
  return <div className="ws-empty">
    <span className="ws-icon-tile"><WorkspaceIcon name={icon} /></span>
    <strong>{title}</strong><p>{description}</p>
  </div>;
}

export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link className="ws-text-link" href={href}>{children}<WorkspaceIcon name="arrow" /></Link>;
}

export function Metric({ label, value, note, icon }: {
  label: string; value: string | number; note: string; icon: Parameters<typeof WorkspaceIcon>[0]["name"];
}) {
  return <div className="panel ws-metric">
    <div><span className="ws-icon-tile"><WorkspaceIcon name={icon} /></span><span>{label}</span></div>
    <strong>{value}</strong><small>{note}</small>
  </div>;
}
