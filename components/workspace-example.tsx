import type { WorkspaceSection } from "@/components/workspace-frame";

const examples: Record<string, { title: string; details: string; result: string }> = {
  Overview: { title: "Sales order → protected payment", details: "Atlas Studio · 2 design services · 60 USDC", result: "Order created → invoice issued → escrow funded" },
  Invoices: { title: "Invoice INV-0042", details: "Atlas Studio · 60 USDC · delivery in 7 days", result: "Awaiting buyer funding" },
  Escrow: { title: "Protected payment · INV-0042", details: "Buyer deposits 60 USDC after the invoice is issued", result: "After delivery, buyer approval releases funds" },
  "Sales orders": { title: "Order SO-0042", details: "Atlas Studio · 2 × design service · 30 USDC each", result: "Total 60 USDC · ready to create an invoice" },
  Business: { title: "Business workspace", details: "Atlas Studio · customer · design service", result: "Orders, inventory and payments in one workspace" },
  Contacts: { title: "Customer · Atlas Studio", details: "Customer record with a Solana wallet address", result: "Can be selected when creating an order" },
  Purchasing: { title: "Purchase order PO-001", details: "Office Supply Co. · 10 packaging units", result: "Receive the purchase to update inventory" },
  Inventory: { title: "Stock movement", details: "Main warehouse · packaging · +10 units", result: "Receiving stock is independent of escrow release" },
  Production: { title: "Work order WO-001", details: "Main warehouse · prepare 2 product packages", result: "Completing work records the material movement" },
  Payroll: { title: "Payroll obligation", details: "Team member · monthly compensation · 500 USDC", result: "Outstanding until recorded as paid" },
  Accounting: { title: "Settlement journal", details: "INV-0042 · merchant payment · 60 USDC", result: "A verified release is linked to its transaction signature" },
  Conversion: { title: "Currency conversion", details: "TRY → USDC · indicative mock quote", result: "A simulation; no real currency is exchanged" },
  Workspace: { title: "Company workspace", details: "Atlas Studio · company profile", result: "Business records are organized by workspace" },
};

export function WorkspaceExample({ section, context }: { section: WorkspaceSection; context?: string }) {
  const example = examples[context ?? ""] ?? examples[section];
  return <section className="workspace-example" aria-label="Illustrative example">
    <div className="workspace-example-heading"><span>ILLUSTRATIVE EXAMPLE</span><span>Not a live transaction</span></div>
    <div className="workspace-example-content"><div><h2>{example.title}</h2><p>{example.details}</p></div><p className="workspace-example-result">{example.result}</p></div>
  </section>;
}
