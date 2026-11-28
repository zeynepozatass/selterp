import { Skeleton, SkeletonRows } from "@/components/ui/skeleton";

export function InvoiceSkeleton({ label = "Loading the invoice from Solana Devnet…" }: { label?: string }) {
  return <div className="invoice-skeleton">
    <div className="detail-summary" aria-hidden="true"><Skeleton className="skeleton-total" /><Skeleton className="skeleton-pill" /></div>
    <div className="invoice-skeleton-steps" aria-hidden="true">{Array.from({ length: 4 }, (_, index) =>
      <Skeleton key={index} className="skeleton-step" />)}</div>
    <SkeletonRows label={label} />
  </div>;
}
