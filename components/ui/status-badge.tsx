import type { Status } from "@/lib/escrow";

const tones: Record<Status, string> = {
  "Awaiting funding": "awaiting",
  Funded: "funded",
  Delivered: "delivered",
  Released: "released",
  Refunded: "refunded",
  Disputed: "disputed",
};

export function StatusBadge({ status, label = status }: { status: Status; label?: string }) {
  return <span className={`status status-${tones[status]}`}><i aria-hidden="true" />{label}</span>;
}
