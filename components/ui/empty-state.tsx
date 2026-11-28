import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

export function EmptyState({ icon: Icon, title, description, children }: {
  icon: LucideIcon;
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return <div className="empty-state">
    <span className="empty-state-icon"><Icon size={22} aria-hidden="true" /></span>
    <div><h3>{title}</h3><p>{description}</p></div>
    {children}
  </div>;
}
