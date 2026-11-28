import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function PageBanner({ title, description, eyebrow, artwork = "blue", className, children }: {
  title: string;
  description?: string;
  eyebrow?: ReactNode;
  artwork?: "blue" | "amber" | "concrete";
  className?: string;
  children?: ReactNode;
}) {
  return <header className={cn("page-banner", `page-banner-${artwork}`, className)}>
    <div className="page-banner-art" aria-hidden="true"><span /><span /><span /></div>
    <div className="page-banner-copy">
      {eyebrow}
      <h1>{title}</h1>
      {description && <p className="page-banner-description">{description}</p>}
    </div>
    {children && <div className="page-banner-actions">{children}</div>}
  </header>;
}
