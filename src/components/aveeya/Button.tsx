import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { cn } from "./cn";

/** Mirrors the Figma "Button" component set (Type = Primary | Primary Icon | Secondary | Inverse | Inverse Outline | Link). */
export type ButtonType = "primary" | "primary-icon" | "secondary" | "inverse" | "inverse-outline" | "link";

type Props = {
  type?: ButtonType;
  href?: string;
  children: React.ReactNode;
  fullWidth?: boolean;
  className?: string;
  onClick?: () => void;
  submit?: boolean;
  disabled?: boolean;
};

const styles: Record<ButtonType, string> = {
  primary: "bg-inverse text-on-inverse px-[26px] py-[15px] hover:bg-ink-2",
  "primary-icon": "bg-inverse text-on-inverse pl-5 pr-1.5 py-1.5 text-sm hover:bg-ink-2",
  secondary: "border border-line text-ink px-[26px] py-[15px] hover:border-line-strong",
  inverse: "bg-canvas text-ink px-[26px] py-[15px] hover:bg-subtle",
  "inverse-outline": "border border-white/30 text-on-inverse px-[26px] py-[15px] hover:border-white",
  link: "border-b border-line-strong pb-1.5 text-ink hover:text-ink-2",
};

export function Button({ type = "primary", href, children, fullWidth, className, onClick, submit, disabled }: Props) {
  const isLink = type === "link";
  const classes = cn(
    "inline-flex items-center gap-2.5 whitespace-nowrap text-[15px] font-medium leading-6 transition-colors",
    !isLink && "rounded-full justify-center",
    fullWidth && "w-full",
    styles[type],
    className,
  );
  const content = (
    <>
      <span>{children}</span>
      {type === "primary-icon" && (
        <span className="grid size-8 place-items-center rounded-full bg-canvas text-ink">
          <ArrowUpRight size={14} strokeWidth={2} />
        </span>
      )}
      {isLink && <ArrowUpRight size={14} strokeWidth={1.8} />}
    </>
  );
  if (href) return <Link href={href} className={classes}>{content}</Link>;
  return (
    <button type={submit ? "submit" : "button"} onClick={onClick} disabled={disabled} className={cn(classes, "disabled:opacity-40")}>
      {content}
    </button>
  );
}
