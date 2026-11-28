import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { WorkspaceFrame, type WorkspaceSection } from "@/components/workspace-frame";

export function InvoicePageShell({ children, section = "Invoices", location, compact = false }: {
  children: React.ReactNode;
  section?: WorkspaceSection;
  location?: string;
  compact?: boolean;
}) {
  return <WorkspaceFrame section={section} location={location}>
    <div className={compact ? "invoice-reading invoice-reading-compact" : "invoice-reading"}>
      <Link className="landing-text-link invoice-back" href="/dashboard/"><ArrowLeft size={16} aria-hidden="true" /> Back to dashboard</Link>
      {children}
    </div>
  </WorkspaceFrame>;
}
