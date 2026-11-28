import { ExternalLink } from "lucide-react";
import { explorer, shortKey } from "@/lib/escrow";

export function TransactionLink({ signature, label, className }: {
  signature: string;
  label?: string;
  className?: string;
}) {
  return (
    <a className={className} href={explorer("tx", signature)} target="_blank" rel="noopener noreferrer"
      title={signature} aria-label={`${label ?? shortKey(signature)} on Solana Explorer (opens in a new tab)`}>
      {label ?? shortKey(signature)} <ExternalLink size={14} aria-hidden="true" />
    </a>
  );
}
