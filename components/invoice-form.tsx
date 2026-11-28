"use client";

import { useState, type FormEvent } from "react";
import { PublicKey } from "@solana/web3.js";
import { Info, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DAY, formatUsdc, parseUsdc, type PrivateInvoice } from "@/lib/escrow";
import { orderAmount, orderInvoiceInput, type Order } from "@/lib/orders";

export type InvoiceInput = {
  buyer: PublicKey; resolver: PublicKey; amount: bigint; deliveryWindow: number; reviewWindow: number;
  details: Omit<PrivateInvoice, "salt">;
};

export function InvoiceForm({ create, busy, disabled, order }: {
  create: (input: InvoiceInput) => Promise<void>; busy: boolean; disabled: boolean; order?: Order;
}) {
  const [error, setError] = useState("");
  const [lines, setLines] = useState<{ description: string; quantity: string; price: string }[]>([]);
  function editLine(index: number, field: "description" | "quantity" | "price", value: string) {
    setLines((current) => current.map((line, ordinal) => ordinal === index ? { ...line, [field]: value } : line));
  }
  function invoiceLines() {
    return lines.map((line) => ({
      description: line.description.trim(), quantity: Number(line.quantity), unitBaseUnits: parseUsdc(line.price).toString(),
    }));
  }
  let itemTotal = "";
  try { if (lines.length) itemTotal = formatUsdc(orderAmount(invoiceLines())).replaceAll(",", ""); }
  catch { /* The total becomes available when all lines are valid. */ }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const form = new FormData(event.currentTarget);
    const read = (name: string) => String(form.get(name) ?? "").trim();
    try {
      if (order) {
        await create(orderInvoiceInput(order));
        return;
      }
      let buyer: PublicKey;
      let resolver: PublicKey;
      try {
        buyer = new PublicKey(read("buyer"));
        resolver = new PublicKey(read("resolver"));
      } catch {
        throw new Error("Enter valid Solana addresses for the buyer and resolver.");
      }
      const description = read("description");
      if (!description) throw new Error("Enter a description for the invoice.");
      const deliveryDays = Number(read("delivery"));
      if (!Number.isInteger(deliveryDays) || deliveryDays < 1 || deliveryDays > 30) {
        throw new Error("Enter a delivery deadline between 1 and 30 whole days after funding.");
      }
      const items = lines.length ? invoiceLines() : undefined;
      await create({
        buyer, resolver, amount: items ? orderAmount(items) : parseUsdc(read("amount")),
        deliveryWindow: deliveryDays * DAY, reviewWindow: 3 * DAY,
        details: { reference: read("reference"), customer: "", description, lines: items },
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create the invoice.");
    }
  }

  return <form className="invoice-form" onSubmit={(event) => void submit(event)}>
    <fieldset className="form-grid" disabled={busy}>
      <label className="span-two">Buyer wallet<input name="buyer" placeholder="Solana wallet address" defaultValue={order?.buyer} readOnly={!!order} required maxLength={44} spellCheck={false} /></label>
      <label>Amount in USDC{order || lines.length
        ? <input key="total" value={order ? formatUsdc(orderAmount(order.lines)).replaceAll(",", "") : itemTotal} readOnly placeholder="Calculated from line items" />
        : <input key="manual" name="amount" placeholder="0.00" required inputMode="decimal" maxLength={21} />}</label>
      <label>Delivery deadline <span>Days after funding</span><input type="number" name="delivery" min="1" max="30" defaultValue={order?.deliveryDays ?? 7} readOnly={!!order} required /></label>
      <label className="span-two">Description<textarea name="description" placeholder="Goods or services on this order" defaultValue={order?.description} readOnly={!!order} rows={3} maxLength={300} required /></label>
      <label className="span-two">Dispute resolver wallet<input name="resolver" placeholder="A separate wallet agreed by both parties" defaultValue={order?.resolver} readOnly={!!order} required maxLength={44} spellCheck={false} /></label>
      <label>Buyer review <span>Days after delivery</span><input type="number" value={order?.reviewDays ?? 3} readOnly /></label>
      <label>Order reference {!order && <span>Optional</span>}<input name="reference" placeholder="ORD-1049" defaultValue={order?.reference} readOnly={!!order} maxLength={60} /></label>
    </fieldset>
    {order ? <section className="erp-lines">
      <h2>Order line items</h2>
      <ul className="erp-register">{order.lines.map((line, index) => <li key={index} className="erp-record">
        <span>{line.quantity} × {line.description}</span><strong>{formatUsdc(BigInt(line.unitBaseUnits) * BigInt(line.quantity))} USDC</strong>
      </li>)}</ul>
    </section> : <fieldset className="erp-lines" disabled={busy}>
      <legend>Invoice line items (optional)</legend>
      {lines.map((line, index) => <div key={index} className="form-grid erp-line erp-line-price">
        <label>Item {index + 1}<input required maxLength={150} value={line.description} onChange={(event) => editLine(index, "description", event.target.value)} /></label>
        <label>Quantity<input type="number" min={1} max={1_000_000} required value={line.quantity} onChange={(event) => editLine(index, "quantity", event.target.value)} /></label>
        <label>Unit price (USDC)<input inputMode="decimal" required value={line.price} onChange={(event) => editLine(index, "price", event.target.value)} /></label>
      </div>)}
      <div className="erp-actions"><Button type="button" variant="outline" disabled={lines.length >= 20}
        onClick={() => setLines((current) => [...current, { description: "", quantity: "1", price: "" }])}>Add line</Button>
        {lines.length > 0 && <Button type="button" variant="ghost" onClick={() => setLines((current) => current.slice(0, -1))}>Remove last line</Button>}
      </div>
    </fieldset>}
    <p className="form-note"><Info size={17} aria-hidden="true" /> The description and order reference stay in this browser. Solana records the settlement terms and a salted SHA-256 invoice hash.</p>
    {error && <p className="inline-error" role="alert">{error}</p>}
    <div className="dialog-footer"><Button type="submit" disabled={busy || disabled}>
      {busy && <LoaderCircle size={17} className="spin" />} {busy ? "Creating invoice…" : "Create invoice"}
    </Button></div>
  </form>;
}
