import { LoaderCircle } from "lucide-react";
import { cn } from "@/lib/utils";

export function LoadingState({ label, className }: { label: string; className?: string }) {
  return <div className={cn("loading-state", className)} role="status">
    <LoaderCircle size={18} className="spin" aria-hidden="true" />{label}
  </div>;
}
