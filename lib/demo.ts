import type { Invoice, Status } from "@/lib/escrow";

export type InvoiceRow = {
  id: string; reference: string; customer: string; amount: bigint;
  status: Status; created: number; initials: string;
  color: "purple" | "peach" | "blue" | "green" | "rose";
  invoice?: Invoice;
};

const at = (day: number) => Date.UTC(2026, 10, day, 12) / 1000;

export const EXAMPLES: InvoiceRow[] = [
  { id: "example-42", reference: "INV-0042", customer: "Northstar Studio", amount: 4_850_000_000n, status: "Funded", created: at(26), initials: "NS", color: "purple" },
  { id: "example-41", reference: "INV-0041", customer: "Forma Supply Co.", amount: 2_350_000_000n, status: "Delivered", created: at(24), initials: "FS", color: "peach" },
  { id: "example-40", reference: "INV-0040", customer: "Meridian Labs", amount: 1_200_000_000n, status: "Awaiting funding", created: at(22), initials: "ML", color: "blue" },
  { id: "example-39", reference: "INV-0039", customer: "Orbit Works", amount: 6_750_000_000n, status: "Released", created: at(20), initials: "OW", color: "green" },
  { id: "example-38", reference: "INV-0038", customer: "Atlas Components", amount: 980_000_000n, status: "Disputed", created: at(19), initials: "AC", color: "rose" },
];

