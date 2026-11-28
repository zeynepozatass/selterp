"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import type { PublicKey } from "@solana/web3.js";
import {
  ArrowRight, Building2, ChevronRight, CircleHelp, ClipboardList, ExternalLink, FilePlus2, Info,
  FileText, ListTodo, LockKeyhole, Plus, ReceiptText, RefreshCw,
  Search, ShieldCheck, X,
} from "lucide-react";
import { WorkspaceFrame, type SettlementSection } from "@/components/workspace-frame";
import { PageBanner } from "@/components/page-banner";
import { AmountDisplay } from "@/components/ui/amount-display";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton, SkeletonRows } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  assertDevnetProgram, availableActions, explorer, invoiceHref, invoiceStatusLabel, loadInvoices,
  readPrivate, readableTransactionError, shortKey, type Invoice, type Status,
} from "@/lib/escrow";
import { useInvoiceProgram } from "@/lib/use-invoice-program";
import { useErp } from "@/components/erp-workspace";

const moneyStates: Status[] = ["Funded", "Delivered", "Disputed"];
const invoiceStates: Status[] = ["Awaiting funding", "Funded", "Delivered", "Released", "Disputed", "Refunded"];
const invoiceRefreshInterval = 30_000;
type InvoiceFilter = "All invoices" | Status;
const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

function rowsFromChain(invoices: Invoice[], program: PublicKey, owner: string) {
  return invoices.map((invoice) => {
    const id = invoice.address.toBase58();
    const isMerchant = invoice.merchant.toBase58() === owner;
    const isBuyer = invoice.buyer.toBase58() === owner;
    const record = isMerchant ? readPrivate(program, invoice.merchant, invoice.address) : null;
    const peer = isMerchant ? invoice.buyer : invoice.merchant;
    return {
      invoice, id, reference: record?.reference || shortKey(invoice.address),
      customer: record?.customer || (isMerchant || isBuyer ? shortKey(peer) : `Merchant ${shortKey(peer)}`),
      role: isMerchant ? "Merchant" : isBuyer ? "Buyer" : "Resolver", peer: peer.toBase58(),
      status: invoice.status, created: invoice.created, amount: invoice.amount,
    };
  });
}

export function Dashboard() {
  const { connection } = useConnection();
  const { publicKey: walletKey } = useWallet();
  const owner = walletKey?.toBase58() ?? "";
  const { state: erp } = useErp(owner);
  const business = erp.records[erp.active];
  const { program, configurationError } = useInvoiceProgram();
  const router = useRouter();
  const [chain, setChain] = useState<{ owner: string; rows: ReturnType<typeof rowsFromChain> } | null>(null);
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(false);
  const [panel, setPanel] = useState<SettlementSection>("Overview");
  const [filter, setFilter] = useState<InvoiceFilter>("All invoices");
  const [search, setSearch] = useState("");
  const [helpOpen, setHelpOpen] = useState(false);
  const requestId = useRef(0);
  const requestInFlight = useRef(false);

  useEffect(() => {
    function readView() {
      const params = new URLSearchParams(window.location.search);
      const legacy = params.get("invoice");
      if (legacy) {
        router.replace(invoiceHref(legacy));
        return;
      }
      const view = params.get("view");
      setPanel(view === "escrow" ? "Escrow" : view === "invoices" ? "Invoices" : "Overview");
      setFilter("All invoices");
      setSearch("");
    }
    readView();
    window.addEventListener("popstate", readView);
    return () => window.removeEventListener("popstate", readView);
  }, [router]);

  const refresh = useCallback(async () => {
    if (!program || !walletKey || requestInFlight.current) return;
    const request = ++requestId.current;
    requestInFlight.current = true;
    const walletAddress = walletKey.toBase58();
    setLoading(true);
    try {
      await assertDevnetProgram(connection, program);
      const invoices = await loadInvoices(connection, program, walletKey, { includeDisputes: true });
      if (request !== requestId.current) return;
      setChain({ owner: walletAddress, rows: rowsFromChain(invoices, program, walletAddress) });
      setLoadError("");
    } catch (cause) {
      if (request === requestId.current) {
        setLoadError(readableTransactionError(cause));
      }
    } finally {
      if (request === requestId.current) {
        requestInFlight.current = false;
        setLoading(false);
      }
    }
  }, [connection, program, walletKey]);

  useEffect(() => {
    void refresh();
    function refreshVisible() {
      if (document.visibilityState === "visible") void refresh();
    }
    const interval = window.setInterval(refreshVisible, invoiceRefreshInterval);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      requestId.current++;
      requestInFlight.current = false;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [refresh]);

  const walletInvoices = chain?.owner === owner ? chain.rows : null;
  const rows = walletInvoices ?? [];

  const panelRows = panel === "Escrow" ? rows.filter((row) => moneyStates.includes(row.status)) : rows;
  const query = search.toLowerCase().trim();
  const visible = panelRows.filter((row) => (filter === "All invoices" || row.status === filter) &&
    [row.reference, row.customer, row.id, row.peer, row.role, invoiceStatusLabel(row.status)]
      .some((field) => field.toLowerCase().includes(query)));
  const filters: InvoiceFilter[] = ["All invoices", ...(panel === "Escrow" ? moneyStates : invoiceStates)];
  const waitingForInvoices = !!program && !!owner && !walletInvoices && !loadError;
  const now = Math.floor(Date.now() / 1000);
  const nextActions = panel === "Overview" && walletKey && !loadError ? rows.flatMap((row) => {
    const actions = availableActions(row.invoice, walletKey, now);
    if (!actions.length) return [];
    const label = row.status === "Delivered" && actions[0].action === "approve" ? "Review delivery"
      : row.status === "Disputed" && actions.length > 1 ? "Resolve dispute" : actions[0].label;
    return [{ ...row, label }];
  }) : [];
  const partyRows = rows.filter((row) => row.role !== "Resolver");
  const held = partyRows.filter((row) => moneyStates.includes(row.status));
  const settled = partyRows.filter((row) => row.status === "Released");
  const waiting = partyRows.filter((row) => row.status === "Awaiting funding");
  const totals = [
    { label: "Total invoiced", value: partyRows.reduce((a, b) => a + b.amount, 0n), detail: `${partyRows.length} invoices` },
    { label: "Held in escrow", value: held.reduce((a, b) => a + b.amount, 0n), detail: `${held.length} active` },
    { label: "Released", value: settled.reduce((a, b) => a + b.amount, 0n), detail: `${settled.length} settled` },
    { label: "Awaiting funding", value: waiting.reduce((a, b) => a + b.amount, 0n), detail: `${waiting.length} open` },
  ];

  function navigate(target: SettlementSection) {
    if (target !== panel) window.history.pushState(null, "", target === "Overview" ? "/dashboard/" : `/dashboard/?view=${target.toLowerCase()}`);
    setPanel(target);
    setFilter("All invoices");
    setSearch("");
  }

  return <WorkspaceFrame section={panel} onNavigate={navigate}>
        {panel !== "Overview" && <PageBanner title={panel} artwork={panel === "Escrow" ? "amber" : "blue"}
          description={undefined}>
          {program && <Button asChild><Link href="/dashboard/invoices/new/"><Plus size={18} /> New invoice</Link></Button>}
        </PageBanner>}
        {panel === "Overview" && <header className="overview-heading">
          <p>WORKSPACE</p><h1>Your business, in view.</h1>
          <span>Orders, invoices and settlement activity in one place.</span>
        </header>}
        {configurationError && <p className="ops-notice" role="status"><Info size={17} aria-hidden="true" />
          Live invoices and escrow are waiting for Devnet setup.</p>}
        {loadError && <div className="ops-notice">
          <Info size={17} aria-hidden="true" />
          <div role="alert">{loadError}{walletInvoices && <p>Showing the last successful invoice list.</p>}</div>
          <Button variant="outline" disabled={loading} onClick={() => void refresh()}>{loading ? "Retrying…" : "Retry"}</Button>
        </div>}
        {panel === "Overview" && <div className="overview-grid">
          <section className="ops-next overview-primary">
            <h2>Settlement overview</h2>
            <div className="overview-amount">{walletInvoices ? <AmountDisplay amount={totals[1].value} /> : "—"}</div>
            <p>{walletInvoices ? "Held in escrow" : "Settlement data will appear when Devnet is configured."}</p>
            <div className="overview-stats">{totals.filter((_, index) => index !== 1).map((total) =>
              <div key={total.label}><span>{total.label}</span><strong>{walletInvoices ? <AmountDisplay amount={total.value} /> : "—"}</strong></div>)}</div>
          </section>
          <section className="ops-next overview-work">
            <h2>Open work</h2>
            <dl>
              <div><dt>Purchases to receive</dt><dd>{business.purchases.filter((item) => !item.received).length}</dd></div>
              <div><dt>Work orders</dt><dd>{business.work.filter((item) => !item.completed).length}</dd></div>
              <div><dt>Payroll outstanding</dt><dd><AmountDisplay amount={business.payroll.filter((item) => !item.paid).reduce((sum, item) => sum + BigInt(item.amount), 0n)} /></dd></div>
            </dl>
            <Link className="ops-next-more" href="/dashboard/business/">Open business <ArrowRight size={15} /></Link>
          </section>
          <section className="ops-next overview-status">
            <h2>Settlement status</h2>
            <p className="overview-status-label"><span />{program && !loadError ? "Devnet configured" : "Setup required"}</p>
            <p>{program && !loadError ? "Invoices are connected to Solana Devnet." : "Connect a deployed program to load invoices."}</p>
            <button className="ops-next-more" onClick={() => navigate("Invoices")}>View invoices <ArrowRight size={15} /></button>
          </section>
          <div className="ops-overview-content">
          {(walletInvoices || waitingForInvoices) && <section className="ops-next" aria-labelledby="next-actions-heading">
            <h2 id="next-actions-heading"><ListTodo size={20} aria-hidden="true" /> Next payment actions</h2>
            <div>
              {waitingForInvoices ? <SkeletonRows label="Loading payment actions…" rows={2} />
                : nextActions.length ? <ul>{nextActions.slice(0, 3).map(({ id, reference, role, label }) =>
                  <li key={id}><Link href={invoiceHref(id)} aria-label={`${label} for invoice ${reference}`}>
                    <span><strong>{label}</strong><small>{reference} · {role}</small></span>
                    <ArrowRight size={18} aria-hidden="true" />
                  </Link></li>)}</ul>
                : <p>{walletInvoices && !loadError ? "No invoices need an action from this wallet."
                  : "Payment actions are unavailable until invoices load."}</p>}
              {nextActions.length > 3 && <button className="ops-next-more" onClick={() => navigate("Invoices")}>
                Browse all invoices <ArrowRight size={15} aria-hidden="true" />
              </button>}
            </div>
          </section>}
          <section className="ops-next" aria-labelledby="operations-heading">
            <h2 id="operations-heading">Operations</h2>
            <ul>
              <li><Link href="/dashboard/orders/"><ClipboardList size={20} aria-hidden="true" />
                <span><strong>Sales orders</strong><small>Create orders and prepare invoices</small></span><ChevronRight size={17} aria-hidden="true" /></Link></li>
              <li><Link href="/dashboard/business/"><Building2 size={20} aria-hidden="true" />
                <span><strong>Business</strong><small>Manage contacts, stock and company records</small></span><ChevronRight size={17} aria-hidden="true" /></Link></li>
            </ul>
          </section>
          </div>
        </div>}
        {panel !== "Overview" && (walletInvoices || waitingForInvoices) && <section className="invoice-section">
          <div className="section-heading">
            <div><h2>{panel === "Escrow" ? "Active escrow" : "Invoice register"}</h2>
              <p>{panel === "Escrow" ? "Invoices with USDC held in escrow." : "Your invoices and disputes assigned to your wallet."}</p></div>
            {owner && program && <Button variant="ghost" size="icon" disabled={loading} aria-label="Refresh invoices" onClick={() => void refresh()}>
              <RefreshCw size={18} className={loading ? "spin" : ""} /></Button>}
          </div>
          <div className="table-tools">
            <label className="search"><Search size={17} /><input placeholder="Search invoices..." value={search}
              onChange={(event) => setSearch(event.target.value)} aria-label="Search invoices" />
              {search && <button aria-label="Clear search" onClick={() => setSearch("")}><X size={15} /></button>}
            </label>
            <select className="ops-status-filter" aria-label="Filter invoices by status" value={filter}
              onChange={(event) => setFilter(event.target.value as InvoiceFilter)}>
              {filters.map((status) => <option key={status} value={status}>{status === "All invoices" ? status : invoiceStatusLabel(status)}</option>)}
            </select>
          </div>
          {waitingForInvoices ? <SkeletonRows className="invoice-list-skeleton" label="Loading Devnet invoices…" rows={4} />
          : visible.length ? <div className="table-scroll"><table className="invoice-table" role="table" aria-label="Wallet invoices">
            <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Invoice</th><th role="columnheader" scope="col">Counterparty</th><th role="columnheader" scope="col">Amount</th><th role="columnheader" scope="col">Status</th><th role="columnheader" scope="col">Created</th><th role="columnheader" scope="col"><span className="sr-only">Details</span></th></tr></thead>
            <tbody role="rowgroup">{visible.map((row) => <tr role="row" key={row.id}>
              <td role="cell" className="invoice-cell-reference"><Link className="invoice-id" href={invoiceHref(row.id)}><FileText size={16} aria-hidden="true" /> {row.reference}</Link></td>
              <td role="cell" className="invoice-cell-party"><span className="invoice-counterparty"><span title={row.peer}>{row.customer}</span><small>You are the {row.role.toLowerCase()}</small></span></td>
              <td role="cell" className="amount"><AmountDisplay amount={row.amount} /></td><td role="cell" className="invoice-cell-status"><StatusBadge status={row.status} label={invoiceStatusLabel(row.status)} /></td>
              <td role="cell" className="created">{dateFormat.format(row.created * 1000)}</td>
              <td role="cell" className="invoice-cell-open"><Button variant="ghost" size="icon" asChild><Link href={invoiceHref(row.id)} aria-label={`View ${row.reference}`}>
                <ChevronRight size={17} /></Link></Button></td>
            </tr>)}</tbody>
          </table></div>
          : panelRows.length > 0 ? <EmptyState icon={Search} title="No matching invoices" description="Try another search or status.">
            <Button variant="outline" onClick={() => { setFilter("All invoices"); setSearch(""); }}>Clear filters</Button>
          </EmptyState>
          : panel === "Escrow"
            ? <EmptyState icon={LockKeyhole} title="No active escrow" description="Invoices will appear here when USDC is locked in a vault." />
            : <EmptyState icon={FilePlus2} title="No invoices yet" description="Create an invoice or open a shared invoice. Disputes assigned to your wallet also appear here.">
              <Button variant="outline" asChild><Link href="/dashboard/invoices/new/">Create an invoice</Link></Button>
            </EmptyState>}
          <div className="table-footer"><span role="status">{walletInvoices
            ? `${visible.length} of ${panelRows.length} ${panelRows.length === 1 ? "invoice" : "invoices"}`
            : "Waiting for invoice data"}</span>
            <span><ShieldCheck size={15} /> Solana Devnet accounts</span></div>
        </section>}
        <footer className="workspace-footer"><button className="ops-help" onClick={() => setHelpOpen(true)}><CircleHelp size={17} aria-hidden="true" /> How settlement works</button></footer>
    <Modal open={helpOpen} onOpenChange={setHelpOpen}
      title="How settlement works" description="Three wallets coordinate a payment on Solana devnet.">
      <ol className="help-list">
        <li><strong>Create an invoice</strong><p>The merchant sets the USDC amount, buyer, resolver and time windows.</p></li>
        <li><strong>Fund and deliver</strong><p>The buyer deposits USDC into the vault. The merchant marks delivery before the deadline. A missed delivery allows a buyer refund.</p></li>
        <li><strong>Review and settle</strong><p>The buyer can approve release or open a dispute during review. After an undisputed review expires, anyone can submit a release.</p></li>
        <li><strong>Resolve a dispute</strong><p>The named resolver chooses release or refund within seven days. After that, anyone can submit a refund to the buyer.</p></li>
      </ol>
    </Modal>
  </WorkspaceFrame>;
}
