import { Suspense } from "react";
import { CreateInvoicePage } from "@/components/create-invoice-page";
import { InvoicePageShell } from "@/components/invoice-page-shell";
import { PageBanner } from "@/components/page-banner";
import { LoadingState } from "@/components/ui/loading-state";

export const metadata = { title: "New invoice | Selterp" };

export default function NewInvoicePage() {
  return <Suspense fallback={<InvoicePageShell compact location="Create invoice">
    <PageBanner title="Create invoice" />
    <div className="invoice-page-card"><LoadingState label="Opening invoice form…" /></div>
  </InvoicePageShell>}><CreateInvoicePage /></Suspense>;
}
