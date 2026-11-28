"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { WorkspaceFrame } from "@/components/workspace-frame";
import { PageBanner } from "@/components/page-banner";
import { Button } from "@/components/ui/button";
import { TransactionLink } from "@/components/ui/transaction-link";
import { useJournal } from "@/components/journal-sync";
import { directJournal } from "@/lib/journal";
import { parseUsdc, formatUsdc, invoiceHref, readableTransactionError } from "@/lib/escrow";
import { listOrders, newOrder, saveOrder } from "@/lib/orders";
import { makeWorkspaceBackup, restoreWorkspaceBackup } from "@/lib/workspace-backup";
import { payDirect, purchaseAmount, type Payable } from "@/lib/direct-payments";
import {
  balance, companyProfile, completeWork, defaultCompany, dispatchOrder, erpChanged, findRecord,
  inventoryChange, mockBalance, mockQuote, moneyText, newErp, positiveStockLines, readErp, receivePurchase, recordMockConversion, required,
  transferStock, updateErp, walletAddress, type Erp, type Operations,
} from "@/lib/erp";

const sections = ["Overview", "Contacts", "Purchasing", "Inventory", "Production", "Payroll", "Accounting", "Conversion", "Workspace"] as const;
type Section = typeof sections[number];

export function useErp(wallet?: string) {
  const [state, setState] = useState(newErp);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!wallet) return;
    function read() {
      try { setState(readErp(wallet!)); setError(""); }
      catch { setError("Workspace storage is unavailable. Check the browser’s storage settings."); }
    }
    read();
    window.addEventListener("storage", read);
    window.addEventListener(erpChanged, read);
    return () => {
      window.removeEventListener("storage", read);
      window.removeEventListener(erpChanged, read);
    };
  }, [wallet]);
  return { state, error };
}

function Select({ name, label, rows, optional = false }: {
  name: string; label: string; rows: { id: string; name: string }[]; optional?: boolean;
}) {
  return <label>{label}<select name={name} required={!optional} defaultValue="">
    <option value="">{optional ? "None" : "Select…"}</option>
    {rows.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
  </select></label>;
}

function StockLines({ operations, price }: { operations: Operations; price?: boolean }) {
  const [count, setCount] = useState(1);
  return <fieldset className="erp-lines"><legend>{price ? "Purchase items" : "Materials consumed"}</legend>
    {Array.from({ length: count }, (_, index) => <div className={price ? "erp-line erp-line-price" : "erp-line"} key={index}>
      <Select name="item" label={`Item ${index + 1}`} rows={operations.items} />
      <label>Quantity<input name="quantity" type="number" min={1} max={1_000_000} defaultValue={1} required /></label>
      {price && <label>Unit price (USDC)<input name="unit" inputMode="decimal" required /></label>}
    </div>)}
    <div className="erp-actions">
      <Button type="button" variant="outline" disabled={count >= 20} onClick={() => setCount(count + 1)}>Add line</Button>
      {count > 1 && <Button type="button" variant="ghost" onClick={() => setCount(count - 1)}>Remove last line</Button>}
    </div>
  </fieldset>;
}

function Register({ title, empty, children }: { title: string; empty: string; children: ReactNode[] }) {
  return <section className="invoice-page-card erp-card">
    <h2>{title}</h2>
    {children.length ? <ul className="erp-register">{children}</ul> : <p className="order-note">{empty}</p>}
  </section>;
}

function RecordRow({ title, description, children }: { title: string; description?: string; children?: ReactNode }) {
  return <li className="erp-record"><div><strong>{title}</strong>{description && <p>{description}</p>}</div>{children}</li>;
}

export function ErpWorkspace() {
  const { publicKey, signTransaction } = useWallet();
  const { connection } = useConnection();
  const wallet = publicKey?.toBase58();
  const { state, error: storageError } = useErp(wallet);
  const [section, setSection] = useState<Section>("Overview");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [activePayment, setActivePayment] = useState<Payable | null>(null);
  const [formVersion, setFormVersion] = useState(0);
  const [editingContact, setEditingContact] = useState("");
  const company = state.companies.find(({ id }) => id === state.active)!;
  const operations = state.records[company.id];
  const contact = operations.contacts.find(({ id }) => id === editingContact);
  const [orders, setOrders] = useState<ReturnType<typeof listOrders>>([]);
  const journal = useJournal(publicKey).filter((entry) => entry.companyId === company.id);
  useEffect(() => {
    if (!publicKey) return;
    const key = publicKey;
    function read() {
      try { setOrders(listOrders(key)); }
      catch { setOrders([]); }
    }
    read();
    window.addEventListener("storage", read);
    window.addEventListener("selterp:orders-changed", read);
    return () => {
      window.removeEventListener("storage", read);
      window.removeEventListener("selterp:orders-changed", read);
    };
  }, [publicKey]);
  const sales = orders.filter((order) => (order.companyId ?? defaultCompany) === company.id);
  const display = (items: { id: string; name: string }[], id: string) => items.find((row) => row.id === id)?.name ?? id;
  const itemName = (id: string) => display(operations.items, id);
  const warehouseName = (id: string) => display(operations.warehouses, id);
  const unpaid = operations.payroll.filter((entry) => !entry.paid);
  const openPurchases = operations.purchases.filter((entry) => !entry.received);
  const openWork = operations.work.filter((entry) => !entry.completed);
  const unshipped = sales.filter((order) => order.lines.some((line) => line.itemId) && !operations.dispatched.includes(order.id));
  const paidToMerchant = journal.reduce((sum, entry) => entry.status === "Released" ? sum + BigInt(entry.received) : sum, 0n);
  const refundedToBuyer = journal.reduce((sum, entry) => entry.status === "Refunded" ? sum + BigInt(entry.received) : sum, 0n);
  const accounting = [
    ...journal.map((entry) => ({ ...entry, type: `Invoice ${entry.status.toLowerCase()}`, amount: entry.received })),
    ...directJournal(operations).map((entry) => ({ ...entry, invoice: undefined })),
  ].sort((a, b) => b.time - a.time);

  async function run(edit: (erp: Erp, bank: Operations) => void, feedback: string, reset = true, onSaved?: () => void) {
    if (!wallet || busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await updateErp(wallet, (erp) => {
        if (erp.active !== company.id) throw new Error("The active workspace changed. Try again.");
        edit(erp, erp.records[company.id]);
      });
      setMessage(feedback);
      onSaved?.();
      if (reset) setFormVersion((version) => version + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The record could not be saved.");
    } finally { setBusy(false); }
  }

  async function pay(target: Payable) {
    if (!publicKey || busy) return;
    setBusy(true);
    setActivePayment(target);
    setError("");
    setMessage("");
    try {
      const result = await payDirect(connection, publicKey, company.id, target, signTransaction);
      setMessage(result === "confirmed" ? "Devnet USDC payment confirmed." : "Payment submitted. Use Check payment to look up its signature.");
    } catch (cause) {
      setError(readableTransactionError(cause));
    } finally {
      setActivePayment(null);
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>, edit: (data: FormData, erp: Erp, bank: Operations) => void, feedback: string, onSaved?: () => void) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void run((erp, bank) => edit(data, erp, bank), feedback, true, onSaved);
  }

  const value = (data: FormData, key: string) => String(data.get(key) ?? "").trim();
  const id = () => crypto.randomUUID();
  const stockLines = (data: FormData) => {
    const quantities = data.getAll("quantity");
    return data.getAll("item").map((item, index) => ({ item: String(item), quantity: Number(quantities[index]) }));
  };
  const inputsReady = operations.items.length > 0 && operations.warehouses.length > 0;
  const formKey = company.id + ":" + formVersion;

  return <WorkspaceFrame section="Business" exampleContext={section === "Overview" ? "Business" : section}>
    <PageBanner title={section === "Overview" ? "Business workspace" : section} description={company.name} artwork="concrete">
      <label className="ops-section-control">Business module
        <select className="ops-status-filter" value={section} onChange={(event) => {
          setSection(event.target.value as Section);
          setMessage("");
          setError("");
        }}>{sections.map((name) => <option key={name}>{name}</option>)}</select>
      </label>
    </PageBanner>
    {(error || storageError) && <p className="inline-error" role="alert">{error || storageError}</p>}
    {message && <p className="order-feedback" role="status">{message}</p>}
    {activePayment && <p className="order-feedback" role="status">Waiting for wallet signature or Devnet confirmation…</p>}
    {section === "Overview" && <>
      <form className="invoice-page-card erp-card" onSubmit={(event) => {
        event.preventDefault();
        if (!publicKey) return;
        const data = new FormData(event.currentTarget);
        void run((_, bank) => {
          const buyer = walletAddress(value(data, "sampleBuyer"));
          const resolver = walletAddress(value(data, "sampleResolver"));
          if (buyer === resolver || buyer === publicKey.toBase58() || resolver === publicKey.toBase58()) {
            throw new Error("Use three different merchant, buyer and resolver wallets.");
          }
          if (bank.contacts.some((entry) => entry.name === "Sample customer")) throw new Error("Sample records already exist in this workspace.");
          const item = crypto.randomUUID();
          const warehouse = crypto.randomUUID();
          const customer = crypto.randomUUID();
          bank.contacts.push({ id: customer, role: "Customer", name: "Sample customer", wallet: buyer, email: "" });
          bank.items.push({ id: item, sku: "SAMPLE-01", name: "Sample product" });
          bank.warehouses.push({ id: warehouse, name: "Sample warehouse" });
          inventoryChange(bank, warehouse, [{ item, quantity: 10 }], "Sample opening stock");
          saveOrder(publicKey, newOrder({
            companyId: company.id, customerId: customer, reference: "SAMPLE-001", customer: "Sample customer",
            description: "Sample product and service", buyer, resolver, deliveryDays: 7, reviewDays: 3,
            lines: [{ itemId: item, description: "Sample product", quantity: 2, unitBaseUnits: "25000000" },
              { description: "Sample service", quantity: 1, unitBaseUnits: "10000000" }],
          }));
        }, "Sample customer, stock and order created.", false);
      }}>
        <h2>Create sample records</h2>
        <p className="order-note">Use wallets you control for the buyer and resolver so they can sign the invoice actions.</p>
        <div className="form-grid">
          <label>Sample buyer wallet<input name="sampleBuyer" required maxLength={44} spellCheck={false} /></label>
          <label>Sample resolver wallet<input name="sampleResolver" required maxLength={44} spellCheck={false} /></label>
        </div>
        <div><Button variant="outline" disabled={busy}>Create sample records</Button></div>
      </form>
      <div className="erp-metrics ops-business-metrics">
        <div><strong>{openPurchases.length}</strong><span>Purchases to receive</span></div>
        <div><strong>{openWork.length}</strong><span>Open work orders</span></div>
        <div><strong>{formatUsdc(unpaid.reduce((sum, row) => sum + BigInt(row.amount), 0n))} USDC</strong><span>Payroll outstanding</span></div>
        <div><strong>{unshipped.length}</strong><span>Sales to dispatch</span></div>
      </div>
      <div className="erp-columns">
      <Register title="Open work" empty="No purchases, work orders or shipments waiting for action.">
        {[
          ...openPurchases.map((entry) => ({ id: entry.id, title: entry.reference, action: "Receive purchase", section: "Purchasing" as const })),
          ...openWork.map((entry) => ({ id: entry.id, title: entry.reference, action: "Complete work order", section: "Production" as const })),
          ...unshipped.map((entry) => ({ id: entry.id, title: entry.reference, action: "Dispatch sale", section: "Inventory" as const })),
        ].slice(0, 12).map((entry) => <RecordRow key={entry.id} title={entry.title}>
          <Button variant="outline" onClick={() => setSection(entry.section)}>{entry.action}</Button>
        </RecordRow>)}
      </Register>
      </div>
    </>}
    {section === "Accounting" && <>
      {journal.length > 0 && <div className="erp-metrics ops-business-metrics" aria-label="Verified settlement balances">
        <div><strong>{formatUsdc(paidToMerchant)} USDC</strong><span>Released to merchant</span></div>
        <div><strong>{formatUsdc(refundedToBuyer)} USDC</strong><span>Refunded to buyer</span></div>
      </div>}
      <Register title="Recent stock movements" empty="Receipts, production, dispatches and adjustments will appear here.">
        {operations.movements.slice(-8).reverse().map((entry) => <RecordRow key={entry.id} title={entry.source}
          description={`${warehouseName(entry.warehouse)} · ${itemName(entry.item)} · ${new Date(entry.at).toLocaleString()}`}>
          <strong>{entry.quantity > 0 ? "+" : ""}{entry.quantity}</strong></RecordRow>)}
      </Register>
      <Register title="Accounting journal" empty="Confirmed invoice, supplier and salary payments will appear here.">
        {accounting.map((entry) => <RecordRow key={entry.signature + entry.reference}
          title={entry.reference} description={`${entry.type} · ${formatUsdc(BigInt(entry.amount))} USDC · ${new Date(entry.time).toLocaleString()} · ${entry.recipient}`}>
          <div className="erp-actions">{entry.invoice && <Link href={invoiceHref(entry.invoice)}>Invoice</Link>}
            <TransactionLink signature={entry.signature} /></div>
        </RecordRow>)}
      </Register>
    </>}
    {section === "Workspace" && <div className="erp-columns">
      <section className="invoice-page-card erp-card">
        <h2>Workspace backup</h2>
        <p className="order-note">Download private company, order and invoice details as an unencrypted file. Keep it somewhere secure. Restore only adds missing records for this wallet; existing data is never overwritten. On-chain state is not changed.</p>
        <div className="erp-actions"><Button type="button" variant="outline" disabled={!wallet} onClick={() => {
          if (!wallet) return;
          try {
            const backup = makeWorkspaceBackup(localStorage, wallet);
            const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }));
            const link = document.createElement("a"); link.href = url; link.download = `selterp-backup-${wallet.slice(0, 8)}.json`; link.click();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            setError(""); setMessage("Backup downloaded. Store it securely.");
          } catch (cause) { setError(cause instanceof Error ? cause.message : "Backup could not be created."); }
        }}>Download backup</Button></div>
        <label>Restore a backup<input type="file" accept="application/json,.json" disabled={!wallet} onChange={(event) => {
          const file = event.currentTarget.files?.[0]; event.currentTarget.value = "";
          if (!file || !wallet) return;
          if (file.size > 5 * 1024 * 1024) { setError("Backup exceeds the 5 MB limit."); return; }
          void file.text().then((text) => {
            const result = restoreWorkspaceBackup(localStorage, wallet, text);
            window.dispatchEvent(new Event(erpChanged)); window.dispatchEvent(new Event("selterp:orders-changed"));
            setError(""); setMessage(`Restored ${result.restored} records; kept ${result.skipped} existing records.`);
          }).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Backup could not be restored."));
        }} /></label>
      </section>
      <section className="invoice-page-card erp-card">
        <h2>Switch workspace</h2>
        <ul className="erp-register">{state.companies.map(({ id, name }) => <RecordRow key={id} title={name}>
          <Button variant="outline" disabled={busy || id === company.id} onClick={() => void run((erp) => { erp.active = id; }, "Workspace selected.")}>
            {id === company.id ? "Active" : "Switch"}</Button></RecordRow>)}</ul>
      </section>
      {[false, true].map((create) => <form className="invoice-page-card erp-card" key={formKey + create}
        onSubmit={(event) => submit(event, (data, erp) => companyProfile(erp, {
          name: value(data, "name"), legalName: value(data, "legalName"), email: value(data, "email"),
        }, create), create ? "Workspace created." : "Company profile saved.")}>
        <h2>{create ? "New workspace" : "Company profile"}</h2>
        <div className="form-grid"><label>Workspace name<input name="name" required maxLength={150} defaultValue={create ? "" : company.name} /></label>
          <label>Legal name<input name="legalName" maxLength={150} defaultValue={create ? "" : company.legalName} /></label>
          <label>Business email<input name="email" type="email" maxLength={150} defaultValue={create ? "" : company.email} /></label></div>
        <div><Button disabled={busy}>{create ? "Create workspace" : "Save profile"}</Button></div>
      </form>)}
    </div>}
    {section === "Contacts" && <div className="erp-columns">
      <form className="invoice-page-card erp-card" key={formKey + (contact?.id ?? "")} onSubmit={(event) => submit(event, (data, _, bank) => {
        const role = value(data, "role") === "Supplier" ? "Supplier" : "Customer";
        const address = walletAddress(value(data, "wallet"));
        const duplicate = bank.contacts.find((entry) => entry.wallet === address && entry.role === role);
        if (duplicate && duplicate.id !== contact?.id) throw new Error("This wallet is already registered for the selected role.");
        const existing = contact ? findRecord(bank.contacts, contact.id, "contact") : undefined;
        if (existing && existing.role !== role) throw new Error("Keep the role of an existing contact. Register the wallet separately for a second role.");
        const record: Operations["contacts"][number] = { id: existing?.id ?? id(), role, name: required(value(data, "name"), "contact name"), wallet: address, email: value(data, "email") };
        if (existing) Object.assign(existing, record);
        else bank.contacts.push(record);
      }, "Contact saved.", () => setEditingContact(""))}>
        <h2>{contact ? "Edit contact" : "Register contact"}</h2>
        <div className="form-grid"><label>Role{contact ? <input name="role" value={contact.role} readOnly />
          : <select name="role"><option>Customer</option><option>Supplier</option></select>}</label>
          <label>Name<input name="name" required maxLength={150} defaultValue={contact?.name} /></label>
          <label>Email<input name="email" type="email" defaultValue={contact?.email} /></label><label>Wallet address<input name="wallet" required maxLength={44} spellCheck={false} defaultValue={contact?.wallet} /></label></div>
        <div className="erp-actions"><Button disabled={busy}>Save contact</Button>
          {contact && <Button type="button" variant="ghost" onClick={() => setEditingContact("")}>Cancel edit</Button>}</div>
      </form>
      <Register title="Customers and suppliers" empty="No contacts registered.">
        {operations.contacts.map((entry) => <RecordRow key={entry.id} title={`${entry.name} · ${entry.role}`} description={`${entry.wallet}${entry.email ? " · " + entry.email : ""}`}>
          <Button variant="outline" disabled={busy} onClick={() => setEditingContact(entry.id)}>Edit</Button></RecordRow>)}
      </Register>
    </div>}
    {section === "Inventory" && <>
      <div className="erp-columns">
        <form className="invoice-page-card erp-card" key={formKey + "item"} onSubmit={(event) => submit(event, (data, _, bank) => {
          const sku = required(value(data, "sku"), "SKU").toUpperCase();
          if (bank.items.some((item) => item.sku === sku)) throw new Error("This SKU already exists.");
          bank.items.push({ id: id(), name: required(value(data, "name"), "item name"), sku });
        }, "Item registered.")}><h2>Register an item</h2>
          <div className="form-grid"><label>SKU<input name="sku" required /></label><label>Name<input name="name" required /></label></div>
          <div><Button disabled={busy}>Add item</Button></div>
        </form>
        <form className="invoice-page-card erp-card" key={formKey + "warehouse"} onSubmit={(event) => submit(event, (data, _, bank) => {
          const name = required(value(data, "name"), "warehouse name");
          if (bank.warehouses.some((warehouse) => warehouse.name.toLowerCase() === name.toLowerCase())) throw new Error("This warehouse already exists.");
          bank.warehouses.push({ id: id(), name });
        }, "Warehouse registered.")}><h2>Add a warehouse</h2>
          <div className="form-grid"><label>Warehouse name<input name="name" required /></label></div>
          <div><Button disabled={busy}>Add warehouse</Button></div>
        </form>
        <form className="invoice-page-card erp-card" key={formKey + "adjust"} onSubmit={(event) => submit(event, (data, _, bank) => {
          inventoryChange(bank, value(data, "warehouse"), [{
            item: value(data, "item"), quantity: Number(value(data, "quantity")) * (value(data, "direction") === "Remove" ? -1 : 1),
          }], required(value(data, "reason"), "movement reason"));
        }, "Stock movement recorded.")}><h2>Adjust stock</h2>
          <div className="form-grid"><Select name="warehouse" label="Warehouse" rows={operations.warehouses} /><Select name="item" label="Item" rows={operations.items} />
            <label>Direction<select name="direction"><option>Add</option><option>Remove</option></select></label>
            <label>Quantity<input name="quantity" type="number" min={1} max={1_000_000} required /></label><label>Reason<input name="reason" required /></label></div>
          <div><Button disabled={busy || !inputsReady}>Record movement</Button></div>
        </form>
        <form className="invoice-page-card erp-card" key={formKey + "transfer"} onSubmit={(event) => submit(event, (data, _, bank) => {
          transferStock(bank, value(data, "from"), value(data, "to"), {
            item: value(data, "item"), quantity: Number(value(data, "quantity")),
          });
        }, "Warehouse transfer recorded.")}><h2>Transfer stock</h2>
          <div className="form-grid"><Select name="from" label="From warehouse" rows={operations.warehouses} />
            <Select name="to" label="To warehouse" rows={operations.warehouses} /><Select name="item" label="Item" rows={operations.items} />
            <label>Quantity<input name="quantity" type="number" min={1} max={1_000_000} required /></label></div>
          <div><Button disabled={busy || operations.warehouses.length < 2 || !operations.items.length}>Transfer stock</Button></div>
        </form>
        <form className="invoice-page-card erp-card" key={formKey + "dispatch"} onSubmit={(event) => submit(event, (data, _, bank) => {
          const order = findRecord(sales, value(data, "order"), "sales order");
          dispatchOrder(bank, order.id, order.reference, value(data, "warehouse"), order.lines.flatMap((line) =>
            line.itemId ? [{ item: line.itemId, quantity: line.quantity }] : []));
        }, "Sales order dispatched.")}><h2>Dispatch a sales order</h2>
          <div className="form-grid"><Select name="order" label="Sales order" rows={sales.filter((order) => order.lines.some((line) => line.itemId) &&
            !operations.dispatched.includes(order.id)).map((order) => ({ id: order.id, name: order.reference }))} />
            <Select name="warehouse" label="Ship from" rows={operations.warehouses} /></div>
          <p className="order-note">Dispatch deducts catalog items. Service lines have no stock movement.</p>
          <div><Button disabled={busy || !inputsReady}>Dispatch goods</Button></div>
        </form>
      </div>
      <Register title="Stock balances" empty="Add a warehouse and an item to start tracking stock.">
        {operations.warehouses.flatMap((warehouse) => operations.items.map((item) => <RecordRow key={warehouse.id + item.id}
          title={`${item.sku} · ${item.name}`} description={warehouse.name}><strong>{balance(operations, warehouse.id, item.id)} units</strong></RecordRow>))}
      </Register>
      <Register title="Movement history" empty="No stock movements recorded.">
        {operations.movements.slice().reverse().map((entry) => <RecordRow key={entry.id} title={entry.source}
          description={`${warehouseName(entry.warehouse)} · ${itemName(entry.item)} · ${new Date(entry.at).toLocaleString()}`}>
          <strong>{entry.quantity > 0 ? "+" : ""}{entry.quantity}</strong></RecordRow>)}
      </Register>
    </>}
    {section === "Purchasing" && <div className="erp-columns">
      <form className="invoice-page-card erp-card" key={formKey} onSubmit={(event) => submit(event, (data, _, bank) => {
        const lines = stockLines(data);
        positiveStockLines(bank, lines);
        findRecord(bank.warehouses, value(data, "warehouse"), "warehouse");
        const supplier = findRecord(bank.contacts.filter(({ role }) => role === "Supplier"), value(data, "supplier"), "supplier");
        const prices = data.getAll("unit");
        bank.purchases.push({ id: id(), reference: required(value(data, "reference"), "purchase reference"), supplier: supplier.id,
          warehouse: value(data, "warehouse"), lines: lines.map((line, index) => ({ ...line, price: parseUsdc(String(prices[index])).toString() })), received: false });
      }, "Purchase order saved.")}>
        <h2>Purchase order</h2><div className="form-grid"><label>Reference<input name="reference" required /></label>
          <Select name="supplier" label="Supplier" rows={operations.contacts.filter(({ role }) => role === "Supplier")} />
          <Select name="warehouse" label="Receive into" rows={operations.warehouses} /></div>
        <StockLines operations={operations} price />
        <div><Button disabled={busy || !inputsReady || !operations.contacts.some(({ role }) => role === "Supplier")}>Save purchase</Button></div>
      </form>
      <Register title="Purchase register" empty="No purchase orders. Register a supplier and stock items to start.">
        {operations.purchases.map((order) => <RecordRow key={order.id} title={order.reference} description={`${display(operations.contacts, order.supplier)} · ${warehouseName(order.warehouse)} · ${formatUsdc(purchaseAmount(order.lines))} USDC · ${order.lines.map((line) => `${line.quantity} × ${itemName(line.item)}`).join(", ")}`}>
          <div className="erp-actions">
            <Button variant="outline" disabled={order.received || busy} onClick={() => void run((_, bank) => receivePurchase(bank, order.id), "Purchase received.", false)}>
              {order.received ? "Received" : "Receive stock"}</Button>
            {order.payment?.confirmedAt ? <span>Paid</span> : <Button disabled={busy || (!signTransaction && !order.payment)}
              aria-busy={activePayment?.kind === "supplier" && activePayment.id === order.id}
              onClick={() => void pay({ kind: "supplier", id: order.id })}>
              {activePayment?.kind === "supplier" && activePayment.id === order.id ? "Processing…" : order.payment ? "Check payment" : "Pay Supplier"}
            </Button>}
            {order.payment && <TransactionLink signature={order.payment.signature} />}
          </div></RecordRow>)}
      </Register>
    </div>}
    {section === "Production" && <div className="erp-columns">
      <form className="invoice-page-card erp-card" key={formKey} onSubmit={(event) => submit(event, (data, _, bank) => {
        const inputs = stockLines(data);
        const output = { item: value(data, "output"), quantity: Number(value(data, "outputQuantity")) };
        positiveStockLines(bank, inputs);
        positiveStockLines(bank, [output]);
        findRecord(bank.warehouses, value(data, "warehouse"), "warehouse");
        bank.work.push({ id: id(), reference: required(value(data, "reference"), "work order reference"), warehouse: value(data, "warehouse"), inputs, output, completed: false });
      }, "Work order saved.")}>
        <h2>Work order</h2><div className="form-grid"><label>Reference<input name="reference" required /></label>
          <Select name="warehouse" label="Warehouse" rows={operations.warehouses} /></div>
        <StockLines operations={operations} />
        <div className="form-grid"><Select name="output" label="Finished item" rows={operations.items} />
          <label>Output quantity<input name="outputQuantity" type="number" min={1} max={1_000_000} required /></label></div>
        <div><Button disabled={busy || !inputsReady}>Save work order</Button></div>
      </form>
      <Register title="Work order register" empty="No work orders. Register materials and finished items first.">
        {operations.work.map((work) => <RecordRow key={work.id} title={work.reference} description={`${warehouseName(work.warehouse)} · ${work.inputs.map((line) => `${line.quantity} × ${itemName(line.item)}`).join(", ")} → ${work.output.quantity} × ${itemName(work.output.item)}`}>
          <Button variant="outline" disabled={work.completed || busy} onClick={() => void run((_, bank) => completeWork(bank, work.id), "Work order completed.", false)}>
            {work.completed ? "Completed" : "Complete work"}</Button></RecordRow>)}
      </Register>
    </div>}
    {section === "Payroll" && <>
      <div className="erp-columns">
        <form className="invoice-page-card erp-card" key={formKey + "employee"} onSubmit={(event) => submit(event, (data, _, bank) => {
          const address = value(data, "wallet");
          bank.employees.push({ id: id(), name: required(value(data, "name"), "employee name"), position: required(value(data, "position"), "position"),
            wallet: address ? walletAddress(address) : "" });
        }, "Employee registered.")}><h2>Register an employee</h2><div className="form-grid">
          <label>Name<input name="name" required /></label><label>Position<input name="position" required /></label>
          <label>Wallet (optional)<input name="wallet" maxLength={44} /></label></div><div><Button disabled={busy}>Save employee</Button></div>
        </form>
        <form className="invoice-page-card erp-card" key={formKey + "payroll"} onSubmit={(event) => submit(event, (data, _, bank) => {
          const employee = findRecord(bank.employees, value(data, "employee"), "employee").id;
          const period = value(data, "period");
          if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new Error("Choose a valid payroll month.");
          if (bank.payroll.some((entry) => entry.employee === employee && entry.period === period)) throw new Error("Payroll already exists for this employee and month.");
          bank.payroll.push({ id: id(), employee, period, paid: false, amount: parseUsdc(value(data, "amount")).toString() });
        }, "Salary liability recorded.")}><h2>Salary liability</h2><div className="form-grid">
          <Select name="employee" label="Employee" rows={operations.employees} /><label>Payroll month<input name="period" type="month" placeholder="YYYY-MM" required /></label>
          <label>Amount (USDC)<input name="amount" inputMode="decimal" required /></label></div>
          <div><Button disabled={busy || !operations.employees.length}>Record liability</Button></div>
        </form>
      </div>
      <Register title="Employee register" empty="No employees registered.">
        {operations.employees.map((row) => <RecordRow key={row.id} title={row.name} description={row.position + (row.wallet ? ` · ${row.wallet}` : "")} />)}
      </Register>
      <Register title="Payroll register" empty="No salary liabilities recorded.">
        {operations.payroll.map((row) => <RecordRow key={row.id} title={display(operations.employees, row.employee)}
          description={`${row.period} · ${formatUsdc(BigInt(row.amount))} USDC · ${row.paid ? "Paid" : "Outstanding"}`}>
          <div className="erp-actions">
            {!row.paid && <>
              <Button disabled={busy || (!signTransaction && !row.payment)} aria-busy={activePayment?.kind === "salary" && activePayment.id === row.id}
                onClick={() => void pay({ kind: "salary", id: row.id })}>
                {activePayment?.kind === "salary" && activePayment.id === row.id ? "Processing…" : row.payment ? "Check payment" : "Pay Salary"}</Button>
              <Button variant="outline" disabled={busy || !!row.payment} onClick={() => void run((_, bank) => {
                const liability = findRecord(bank.payroll, row.id, "payroll record");
                if (liability.payment) throw new Error("Check the on-chain payment before recording an external payment.");
                liability.paid = true;
              }, "External payment recorded.", false)}>Record external payment</Button>
            </>}
            {row.payment && <TransactionLink signature={row.payment.signature} />}
          </div></RecordRow>)}
      </Register>
    </>}
    {section === "Conversion" && <div className="erp-columns">
      <form className="invoice-page-card erp-card" key={formKey} onSubmit={(event) => submit(event, (data, _, bank) => {
        const from = value(data, "from") === "USDC" ? "USDC" : "TRY";
        recordMockConversion(bank, mockQuote(from, value(data, "amount"), value(data, "rate")));
      }, "Mock conversion recorded.")}>
        <h2>TRY / USDC conversion</h2><p className="order-note">Simulate a cash-in or cash-out at a specified exchange rate. This records the conversion locally and does not move funds.</p>
        <strong>{formatUsdc(mockBalance(operations.quotes))} simulated USDC</strong>
        <div className="form-grid"><label>Direction<select name="from"><option value="TRY">Cash in · TRY to USDC</option><option value="USDC">Cash out · USDC to TRY</option></select></label>
          <label>Source amount<input name="amount" inputMode="decimal" required /></label>
          <label>TRY per USDC<input name="rate" inputMode="decimal" required /></label></div>
        <div><Button disabled={busy}>Simulate conversion</Button></div>
      </form>
      <Register title="Conversion records" empty="Simulated cash-in and cash-out records will appear here.">
        {operations.quotes.slice().reverse().map((quote) => <RecordRow key={quote.id}
          title={quote.from === "TRY" ? `${moneyText(quote.input, 2)} TRY → ${moneyText(quote.output, 6)} USDC` : `${moneyText(quote.input, 6)} USDC → ${moneyText(quote.output, 2)} TRY`}
          description={`${moneyText(quote.rate, 2)} TRY per USDC · ${new Date(quote.at).toLocaleString()}`} />)}
      </Register>
    </div>}
  </WorkspaceFrame>;
}
