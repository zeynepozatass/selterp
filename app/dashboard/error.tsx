"use client";

import { CircleAlert } from "lucide-react";
import { InvoicePageShell } from "@/components/invoice-page-shell";
import { PageBanner } from "@/components/page-banner";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

export default function WorkspaceError({ reset }: { reset: () => void }) {
  return <InvoicePageShell section="Overview" compact>
    <PageBanner title="Workspace" />
    <div className="invoice-page-card" role="alert">
      <EmptyState icon={CircleAlert} title="The workspace couldn’t load" description="Try opening the workspace again.">
        <Button variant="outline" onClick={reset}>Try again</Button>
      </EmptyState>
    </div>
  </InvoicePageShell>;
}
