"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { ArrowDownLeft, ClipboardList, Plus, RefreshCw, Trash2 } from "lucide-react";
import { WorkspaceFrame } from "@/components/workspace-frame";
import { PageBanner } from "@/components/page-banner";
import { AmountDisplay } from "@/components/ui/amount-display";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { TransactionLink } from "@/components/ui/transaction-link";
import { assertDevnetProgram, invoiceHref, invoiceStatusLabel, loadInvoices, parseUsdc, readableTransactionError, type Invoice } from "@/lib/escrow";
import { issueOrderIntent, listOrders, matchesOrder, newOrder, orderAmount, orderInvoiceAddress, saveOrder, type Order } from "@/lib/orders";
import { useInvoiceProgram } from "@/lib/use-invoice-program";
import { useErp } from "@/components/erp-workspace";
import { defaultCompany } from "@/lib/erp";
import { useJournal } from "@/components/journal-sync";

const blankLine = { description: "", quantity: "1", unit: "", itemId: "" };

function account(value: string, label: string) {
  try {
    const key = new PublicKey(value);
    if (!key.equals(PublicKey.default) && PublicKey.isOnCurve(key.toBytes())) return key;
  } catch {}
  throw new Error(`Enter a valid Solana ${label} wallet.`);
}

export function OrdersWorkspace() {
  const router = useRouter();
  const { publicKey } = useWallet();
  const { connection } = useConnection();
  const { program } = useInvoiceProgram();
  const { state: erp } = useErp(publicKey?.toBase58());
  const companyId = erp.active;
  const { contacts, items } = erp.records[companyId];
  const customers = contacts.filter(({ role }) => role === "Customer");
  const [customerId, setCustomerId] = useState("");
  const customer = customers.find((entry) => entry.id === customerId);
  const [orders, setOrders] = useState<Order[]>([]);
  const [linkedOrderId, setLinkedOrderId] = useState("");
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const journal = useJournal(publicKey);
  const [syncError, setSyncError] = useState("");
  const [loading, setLoading] = useState(false);
  const [localError, setLocalError] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [lines, setLines] = useState([{ ...blankLine, id: 0 }]);
  const [saved, setSaved] = useState("");
  const nextLine = useRef(1);
  const request = useRef(0);
  const syncing = useRef(false);

  useEffect(() => {
    function readLink() { setLinkedOrderId(location.hash.match(/^#order-([a-f0-9]{64})$/)?.[1] ?? ""); }
    readLink();
    window.addEventListener("hashchange", readLink);
    return () => window.removeEventListener("hashchange", readLink);
  }, []);

  useEffect(() => {
    if (linkedOrderId && orders.length) document.getElementById(`order-${linkedOrderId}`)?.scrollIntoView();
  }, [linkedOrderId, orders]);

  const refresh = useCallback(async () => {
    if (!program || !publicKey || syncing.current) return;
    syncing.current = true;
    window.dispatchEvent(new Event("selterp:refresh-journal"));
    const current = ++request.current;
    setLoading(true);
    setSyncError("");
    try {
      const stored = listOrders(publicKey);
      if (!stored.length) return;
      await assertDevnetProgram(connection, program);
      const addresses = new Map(stored.map((order) => [orderInvoiceAddress(program, publicKey, order).toBase58(), order]));
      const linked = (await loadInvoices(connection, program, publicKey))
        .filter((invoice) => invoice.merchant.equals(publicKey) && addresses.has(invoice.address.toBase58()));
      const confirmed = await Promise.all(linked.map(async (invoice) => {
        const order = addresses.get(invoice.address.toBase58());
        return order && await matchesOrder(order, invoice) ? invoice : null;
      }));
      if (current !== request.current) return;
      const matched = confirmed.filter((invoice) => invoice !== null);
      if (matched.length !== linked.length) setSyncError("One or more invoices do not match their saved order details.");
      setInvoices(matched);
    } catch (error) {
      if (current === request.current) setSyncError(readableTransactionError(error));
    } finally {
      if (current === request.current) { syncing.current = false; setLoading(false); }
    }
  }, [connection, program, publicKey]);

  useEffect(() => {
    if (!publicKey) return;
    try { setOrders(listOrders(publicKey)); }
    catch { setLocalError("Browser storage is unavailable. Enable storage to save orders."); }
    void refresh();
    function refreshVisible() { if (document.visibilityState === "visible") void refresh(); }
    const timer = window.setInterval(refreshVisible, 20_000);
    window.addEventListener("focus", refreshVisible);
    function syncOrders() {
      if (!publicKey) return;
      try { setOrders(listOrders(publicKey)); }
      catch { setLocalError("Browser storage is unavailable. Enable storage to read orders."); }
    }
    window.addEventListener("storage", syncOrders);
    return () => {
      request.current++;
      syncing.current = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshVisible);
      window.removeEventListener("storage", syncOrders);
    };
  }, [publicKey, refresh]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!publicKey) return;
    setLocalError("");
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? "").trim();
    try {
      const buyer = account(customer?.wallet ?? value("buyer"), "buyer");
      const resolver = account(value("resolver"), "resolver");
      if (buyer.equals(publicKey) || resolver.equals(publicKey) || buyer.equals(resolver)) throw new Error("Buyer, merchant and resolver must use distinct wallets.");
      const order = newOrder({
        reference: value("reference"), customer: customer?.name ?? value("customer"), description: value("description"),
        companyId, customerId: customer?.id,
        buyer: buyer.toBase58(), resolver: resolver.toBase58(), deliveryDays: Number(value("delivery")), reviewDays: 3,
        lines: lines.map(({ description, quantity, unit, itemId }) => ({
          description: items.find((item) => item.id === itemId)?.name ?? description.trim(),
          quantity: Number(quantity), unitBaseUnits: parseUsdc(unit).toString(), ...(itemId ? { itemId } : {}),
        })),
      });
      if (!order.reference || !order.customer || !order.description ||
        !Number.isInteger(order.deliveryDays) || order.deliveryDays < 1 || order.deliveryDays > 30) throw new Error("Complete the order details and choose a valid delivery window.");
      orderAmount(order.lines);
      saveOrder(publicKey, order);
      setOrders(listOrders(publicKey));
      setSaved(`Order ${order.reference} saved.`);
      setLines([{ ...blankLine, id: nextLine.current++ }]);
      setCustomerId("");
      setShowForm(false);
      void refresh();
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : "The order could not be saved.");
    }
  }

  function updateLine(id: number, field: keyof typeof blankLine, value: string) {
    setLines((previous) => previous.map((line) => line.id === id ? { ...line, [field]: value } : line));
  }
  let total: bigint | undefined;
  try {
    total = orderAmount(lines.map((line) => ({ ...line, description: items.find((item) => item.id === line.itemId)?.name ?? line.description,
      quantity: Number(line.quantity), unitBaseUnits: parseUsdc(line.unit).toString() })));
  } catch {}
  const rows = orders.filter((order) => order.id === linkedOrderId || (order.companyId ?? defaultCompany) === companyId).map((order) => {
    const address = program && publicKey ? orderInvoiceAddress(program, publicKey, order) : null;
    const invoice = invoices.find((entry) => address?.equals(entry.address));
    const proof = journal.find((entry) => entry.program === program?.toBase58() && entry.orderId === order.id);
    return { order, invoice, proof };
  });

  return <WorkspaceFrame section="Sales orders">
    <PageBanner title="Sales orders" artwork="amber"
      description={`${erp.companies.find((company) => company.id === companyId)?.name} · Issue and reconcile escrow invoices from your orders.`}>
      <Button onClick={() => setShowForm(!showForm)} aria-expanded={showForm}><Plus size={17} />{showForm ? "Close order form" : "New order"}</Button>
    </PageBanner>
    {saved && <p className="order-feedback" role="status">{saved}</p>}
    {localError && <p className="inline-error" role="alert">{localError}</p>}
    {showForm && <form className="invoice-page-card order-form" onSubmit={submit}>
      <h2>Order details</h2>
      <div className="form-grid">
        <label>Order reference<input name="reference" required maxLength={60} placeholder="SO-1042" /></label>
        <label>Customer record<select value={customer?.id ?? ""} onChange={(event) => setCustomerId(event.target.value)}>
          <option value="">Enter manually</option>{customers.map((entry) => <option value={entry.id} key={entry.id}>{entry.name}</option>)}</select></label>
        <label>Customer<input key={customer?.id ?? "manual"} name="customer" required maxLength={150} defaultValue={customer?.name} readOnly={!!customer} /></label>
        <label className="span-two">Description<textarea name="description" rows={2} required maxLength={300} /></label>
        <label>Buyer wallet<input key={customer?.id ?? "manual"} name="buyer" required maxLength={44} spellCheck={false} defaultValue={customer?.wallet} readOnly={!!customer} /></label>
        <label>Dispute resolver wallet<input name="resolver" required maxLength={44} spellCheck={false} /></label>
        <label>Delivery days after funding<input name="delivery" type="number" defaultValue={7} min={1} max={30} required /></label>
        <label>Review days after delivery<input type="number" value={3} readOnly /></label>
      </div>
      <h2>Order lines</h2>
      {lines.map(({ id, description, quantity, unit, itemId }, index) => <div className="erp-sales-line" key={id}>
        {items.length > 0 && <label>Catalog item<select value={itemId} onChange={(event) => updateLine(id, "itemId", event.target.value)}>
          <option value="">Service or untracked item</option>{items.map((item) => <option key={item.id} value={item.id}>{item.sku} · {item.name}</option>)}</select></label>}
        <div className="order-line form-grid">
        <label>Item {index + 1}<input required maxLength={150} value={items.find((item) => item.id === itemId)?.name ?? description} readOnly={!!itemId} onChange={(event) => updateLine(id, "description", event.target.value)} /></label>
        <label>Quantity<input required type="number" min={1} max={1_000_000} value={quantity} onChange={(event) => updateLine(id, "quantity", event.target.value)} /></label>
        <label>Unit price (USDC)<input required inputMode="decimal" maxLength={21} value={unit} onChange={(event) => updateLine(id, "unit", event.target.value)} /></label>
        <Button type="button" size="icon" variant="ghost" aria-label={`Remove item ${index + 1}`} disabled={lines.length === 1}
          onClick={() => setLines((previous) => previous.filter((line) => line.id !== id))}><Trash2 size={16} /></Button>
        </div></div>)}
      <div className="order-form-total"><Button type="button" variant="outline" disabled={lines.length >= 20}
        onClick={() => setLines((previous) => [...previous, { ...blankLine, id: nextLine.current++ }])}>Add item</Button>
        <strong>{total === undefined ? "— USDC" : <AmountDisplay amount={total} />}</strong>
      </div>
      <p>Order details are stored in this browser under the connected merchant wallet.</p>
      <div><Button type="submit">Save order</Button></div>
    </form>}
    <section className="invoice-page-card order-book" aria-label="Saved orders">
      <div className="order-heading"><h2>Order register</h2>{program && <Button variant="outline" disabled={loading}
        onClick={() => void refresh()}><RefreshCw size={15} />{loading ? "Checking Devnet…" : "Refresh status"}</Button>}</div>
      {!program && <p className="order-note">Devnet deployment is required to issue invoices and verify payment.</p>}
      {syncError && <p className="inline-error" role="alert">{syncError}</p>}
      {!rows.length && <div className="empty-state"><ClipboardList size={29} /><h3>No sales orders</h3><p>Create an order to start an invoice.</p></div>}
      {rows.map(({ order, invoice }) => <article className="order-book-row" key={order.id} id={`order-${order.id}`}>
        <div><strong>{order.reference}</strong><p>{order.customer} · {order.lines.length} {order.lines.length === 1 ? "item" : "items"}</p>
          <details><summary>Order details</summary><p>{order.description}</p><ul>{order.lines.map((line, index) =>
            <li key={index}>{line.quantity} × {line.description} · <AmountDisplay amount={BigInt(line.unitBaseUnits)} /></li>)}</ul></details></div>
        <AmountDisplay amount={orderAmount(order.lines)} />
        <div>{invoice ? <StatusBadge status={invoice.status} label={invoiceStatusLabel(invoice.status)} /> : <span>Draft</span>}</div>
        {invoice ? <Link className="order-link" href={invoiceHref(invoice.address)}>Open invoice</Link> :
          <div className="erp-actions">
            {publicKey && program && <Button onClick={() => {
              const path = `/dashboard/invoices/new/?order=${order.id}`;
              try { sessionStorage.setItem(issueOrderIntent(publicKey), order.id); }
              catch { /* Manual submission remains available on the invoice page. */ }
              router.push(path);
            }}>Issue invoice</Button>}
            <Link className="order-link" href={`/dashboard/invoices/new/?order=${order.id}`}>Review invoice</Link>
          </div>}
      </article>)}
    </section>
    <section className="invoice-page-card order-book" aria-label="Settlement journal">
      <div className="order-heading"><h2>Settlement journal</h2><ArrowDownLeft size={19} aria-hidden="true" /></div>
      {rows.every(({ invoice, proof }) => !proof && invoice?.status !== "Released" && invoice?.status !== "Refunded") &&
        <p className="order-note">Verified payments and refunds appear here when a linked invoice settles.</p>}
      {rows.filter(({ invoice, proof }) => proof || invoice?.status === "Released" || invoice?.status === "Refunded").map(({ order, invoice, proof }) =>
        <article className="order-book-row" key={order.id}><div><strong>{order.reference}</strong><p>{(proof?.status ?? invoice?.status) === "Released" ? "Merchant payment" : "Buyer refund"}</p></div>
          {proof ? <><AmountDisplay amount={BigInt(proof.received)} /><TransactionLink signature={proof.signature} /></> : <p>Awaiting transaction verification</p>}
        </article>)}
    </section>
  </WorkspaceFrame>;
}
