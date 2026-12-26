import { cn } from "./cn";

/** Aveeya Section.tsx container, shared by the original booking page. */
export function Container({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn("mx-auto w-full max-w-[1440px] px-5 md:px-8 lg:px-20", className)}>{children}</div>;
}
