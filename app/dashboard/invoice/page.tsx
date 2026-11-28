import { Suspense } from "react";
import { InvoiceRecordPage } from "@/components/invoice-record-page";
import { InvoicePageShell } from "@/components/invoice-page-shell";
import { InvoiceSkeleton } from "@/components/invoice-skeleton";
import { PageBanner } from "@/components/page-banner";

export const metadata = { title: "Invoice | Selterp" };

export default function InvoicePage() {
  return <Suspense fallback={<InvoicePageShell location="Invoice record">
    <PageBanner title="Invoice" />
    <div className="invoice-page-card"><InvoiceSkeleton label="Opening invoice…" /></div>
  </InvoicePageShell>}><InvoiceRecordPage /></Suspense>;
}
