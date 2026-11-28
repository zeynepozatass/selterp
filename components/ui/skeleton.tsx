import { cn } from "@/lib/utils";

export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn("skeleton", className)} />;
}

export function SkeletonRows({ label, rows = 3, className }: {
  label: string;
  rows?: number;
  className?: string;
}) {
  return <div className={cn("skeleton-rows", className)} role="status" aria-busy="true">
    <span className="sr-only">{label}</span>
    {Array.from({ length: rows }, (_, index) => <div key={index} className="skeleton-row" aria-hidden="true">
      <Skeleton className="skeleton-line" />
      <Skeleton className="skeleton-line" />
      <Skeleton className="skeleton-pill" />
    </div>)}
  </div>;
}
