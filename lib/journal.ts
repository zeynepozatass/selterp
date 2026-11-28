import type { Connection, PublicKey } from "@solana/web3.js";
import { assertDevnetProgram, loadInvoices, readPrivate } from "./escrow";
import { listOrders, matchesOrder, orderInvoiceAddress, reconcileInvoice } from "./orders";
import { defaultCompany } from "./erp";

export type JournalEntry = {
  program: string; invoice: string; companyId: string; orderId?: string; reference: string;
  status: "Released" | "Refunded"; signature: string; time: number; recipient: string; received: string;
};
export const journalChanged = "selterp:journal-changed";
const prefix = (wallet: PublicKey) => `selterp:journal:v1:${wallet}:`;

export function readJournal(wallet: PublicKey): JournalEntry[] {
  const entries: JournalEntry[] = [];
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index);
    if (!key?.startsWith(prefix(wallet))) continue;
    try {
      const entry = JSON.parse(localStorage.getItem(key) ?? "null") as JournalEntry | null;
      if (entry && typeof entry.signature === "string" && /^\d+$/.test(entry.received) &&
        (entry.status === "Released" || entry.status === "Refunded")) entries.push(entry);
    } catch { /* A damaged entry does not prevent reading other receipts. */ }
  }
  return entries.sort((a, b) => b.time - a.time);
}

export async function syncJournal(connection: Connection, program: PublicKey, wallet: PublicKey) {
  await assertDevnetProgram(connection, program);
  const programId = program.toBase58();
  const orders = new Map(listOrders(wallet).map((order) => [orderInvoiceAddress(program, wallet, order).toBase58(), order]));
  const existing = new Set(readJournal(wallet).filter((entry) => entry.program === programId).map((entry) => entry.invoice));
  const invoices = await loadInvoices(connection, program, wallet);
  const failures: unknown[] = [];
  for (const invoice of invoices) {
    const address = invoice.address.toBase58();
    if (!invoice.merchant.equals(wallet) || existing.has(address) || (invoice.status !== "Released" && invoice.status !== "Refunded")) continue;
    try {
      const order = orders.get(address);
      if (order && !(await matchesOrder(order, invoice))) throw new Error("A settlement invoice did not match its stored order.");
      const proof = await reconcileInvoice(connection, program, invoice);
      if (!proof) continue;
      const details = readPrivate(program, wallet, invoice.address);
      const entry: JournalEntry = {
        program: programId, invoice: address, companyId: order?.companyId ?? details?.companyId ?? defaultCompany, orderId: order?.id,
        reference: order?.reference || details?.reference || address, status: invoice.status, signature: proof.signature,
        time: (proof.time ?? invoice.created) * 1000, recipient: proof.recipient, received: proof.received.toString(),
      };
      localStorage.setItem(prefix(wallet) + programId + ":" + address, JSON.stringify(entry));
      window.dispatchEvent(new Event(journalChanged));
    } catch (error) { failures.push(error); }
  }
  if (failures.length) throw failures[0];
}
