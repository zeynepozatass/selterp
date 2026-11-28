import { formatUsdc } from "@/lib/escrow";
import { cn } from "@/lib/utils";

export function AmountDisplay({ amount, className }: { amount: bigint; className?: string }) {
  return <span className={cn("amount-display", className)}>{formatUsdc(amount)} <small>USDC</small></span>;
}
