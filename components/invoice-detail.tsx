"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Copy, Download, ExternalLink, History } from "lucide-react";
import type { Connection, PublicKey } from "@solana/web3.js";
import { InvoiceLifecycle } from "@/components/invoice-lifecycle";
import { Button } from "@/components/ui/button";
import { AmountDisplay } from "@/components/ui/amount-display";
import { LoadingState } from "@/components/ui/loading-state";
import { SkeletonRows } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { TransactionLink } from "@/components/ui/transaction-link";
import { useToast } from "@/components/ui/toast";
import {
  activityForStatus, availableActions, DAY, explorer, invoiceHref, invoiceStatusLabel, loadActivityPage, readPrivate, saveReceipt, settlementReceipt, shortKey,
  type Action, type Activity, type Invoice,
} from "@/lib/escrow";

function date(timestamp: number) {
  return new Date(timestamp * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

const deadlineHint = {
  "Awaiting funding": "The buyer funds escrow to start the delivery window.",
  Funded: "The merchant confirms delivery. Once the deadline passes, a timeout refund is available.",
  Delivered: "The buyer can approve payment or dispute delivery. Once the review window ends, payment can be released.",
  Disputed: "The resolver can release or refund the payment. Once the resolution window ends, a timeout refund is available.",
  Released: "The escrow was paid to the merchant.",
  Refunded: "The escrow was returned to the buyer.",
};

const historyRetryDelays = [800, 1_600, 3_200, 6_400];
const timelineOrder = ["Awaiting funding", "Funded", "Delivered", "Disputed", "Released", "Refunded"];

type HistoryPage = Awaited<ReturnType<typeof loadActivityPage>>;

function mergeHistory(newer: Activity[], older: Activity[]) {
  const entries = new Map<string, Activity>();
  for (const event of [...newer, ...older]) entries.set(`${event.signature}:${event.status}`, event);
  return [...entries.values()];
}

export function InvoiceDetail({ invoice, program, actor, connection, busy, canTransact, run, error, stage, transaction, checkPending }: {
  invoice: Invoice; program: PublicKey; actor: PublicKey | null; connection: Connection;
  busy: boolean; canTransact: boolean; run: (action: Action) => Promise<void>; error: string; stage: string;
  transaction?: { signature: string; label: string }; checkPending?: () => Promise<void>;
}) {
  const notify = useToast();
  const [latest, setLatest] = useState<HistoryPage | null>(null);
  const [earlier, setEarlier] = useState<HistoryPage | null>(null);
  const [historyState, setHistoryState] = useState<"loading" | "ready" | "error">("loading");
  const [olderState, setOlderState] = useState<"idle" | "loading" | "error">("idle");
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState("");
  const [now, setNow] = useState(() => Date.now() / 1000);
  const { status } = invoice;
  const id = invoice.address.toBase58();
  const activity = useMemo(() => mergeHistory(latest?.activity ?? [], earlier?.activity ?? [])
    .sort((a, b) => timelineOrder.indexOf(a.status) - timelineOrder.indexOf(b.status)), [latest, earlier]);
  const receipt = useMemo(() => settlementReceipt(invoice, activity), [invoice, activity]);
  const cursor = latest?.nextBefore ? (earlier ? earlier.nextBefore : latest.nextBefore) : undefined;
  const hasCurrentTransaction = !!activityForStatus(status, activity);
  const historyGap = latest?.incomplete || earlier?.incomplete || (!cursor &&
    (!hasCurrentTransaction || !activityForStatus("Awaiting funding", activity)));

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now() / 1000), 5_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setHistoryState("loading");
    async function syncHistory(retry: number) {
      try {
        const page = await loadActivityPage(connection, program, invoice.address);
        if (!active) return;
        setLatest((previous) => ({ ...page, activity: mergeHistory(page.activity, previous?.activity ?? []) }));
        if (activityForStatus(status, page.activity) && !page.incomplete &&
          (page.nextBefore || activityForStatus("Awaiting funding", page.activity))) {
          setHistoryState("ready");
          return;
        }
      } catch {
        if (!active) return;
      }
      const delay = historyRetryDelays[retry];
      if (delay === undefined) setHistoryState("error");
      else timer = setTimeout(() => void syncHistory(retry + 1), delay);
    }
    void syncHistory(0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [program, invoice.address, connection, attempt, status]);

  async function loadEarlier() {
    if (!cursor || olderState === "loading") return;
    setOlderState("loading");
    try {
      const page = await loadActivityPage(connection, program, invoice.address, cursor);
      setEarlier((previous) => ({
        ...page, activity: mergeHistory(previous?.activity ?? [], page.activity),
        incomplete: !!previous?.incomplete || page.incomplete,
      }));
      setOlderState("idle");
    } catch {
      setOlderState("error");
    }
  }

  const details = actor?.equals(invoice.merchant)
    ? readPrivate(program, invoice.merchant, invoice.address) : null;
  const actions = actor ? availableActions(invoice, actor, now) : [];

  useEffect(() => {
    if (!receipt || !actor?.equals(invoice.merchant)) return;
    window.dispatchEvent(new Event("selterp:refresh-journal"));
    try { saveReceipt(program, invoice, receipt); }
    catch { setNotice("Browser storage is unavailable. Export the record to keep the receipt."); }
  }, [receipt, actor, invoice, program]);

  async function copyLink() {
    const url = new URL(invoiceHref(id), window.location.origin);
    try {
      await navigator.clipboard.writeText(url.href);
      notify({ tone: "success", message: "Invoice link copied." });
    } catch {
      notify({ tone: "error", message: "Clipboard unavailable. Copy the invoice address to share it." });
    }
  }

  function exportRecord() {
    const record = {
      schema: "centerp-settlement-v1", cluster: "devnet", program: program.toBase58(), mint: invoice.mint.toBase58(),
      invoice: id, status, amountBaseUnits: invoice.amount.toString(),
      merchant: invoice.merchant.toBase58(), buyer: invoice.buyer.toBase58(), resolver: invoice.resolver.toBase58(),
      createdAt: new Date(invoice.created * 1000).toISOString(),
      deadline: invoice.deadline ? new Date(invoice.deadline * 1000).toISOString() : null,
      deliveryWindowSeconds: invoice.deliveryWindow, reviewWindowSeconds: invoice.reviewWindow,
      commitment: invoice.commitment, privateOrder: details, settlement: receipt,
      transactions: activity.map((entry) => ({ ...entry, explorer: explorer("tx", entry.signature) })),
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(record, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `selterp-${id.slice(0, 12)}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }

  return <div className="invoice-detail">
    <div className="detail-summary"><div><span>Invoice amount</span><strong><AmountDisplay amount={invoice.amount} /></strong></div>
      <div role="status" aria-label="Live invoice status"><StatusBadge status={status} label={invoiceStatusLabel(status)} /></div></div>
    <InvoiceLifecycle status={status} activity={activity} />
    <section className="invoice-next-action" aria-label="Invoice actions">
      <h2>{actions.length ? "Available actions" : "What happens next"}</h2>
      <p>{deadlineHint[status]}</p>
      {invoice.deadline > 0 && <p>Current deadline <time dateTime={new Date(invoice.deadline * 1000).toISOString()}>{date(invoice.deadline)}</time></p>}
      {actions.length > 0 && <div className="detail-actions">
        {actions.map(({ action, label, danger }) => <Button key={action} disabled={busy || !canTransact} variant={danger ? "danger" : "primary"}
          onClick={() => void run(action)}>{label}</Button>)}
      </div>}
      {stage && <LoadingState label={stage} />}
      {error && <p className="inline-error" role="alert">{error}</p>}
      {transaction && <TransactionLink className="explorer-line" signature={transaction.signature} label={transaction.label} />}
      {checkPending && !busy && <div className="detail-actions"><Button variant="outline" onClick={() => void checkPending()}>Check confirmation</Button></div>}
    </section>
    <section className="activity" aria-labelledby="invoice-timeline">
      <h2 id="invoice-timeline"><History size={17} aria-hidden="true" /> Transaction timeline</h2>
      {historyState === "loading" && !hasCurrentTransaction && <SkeletonRows label="Looking up confirmed transaction signatures…" rows={2} />}
      {historyState !== "loading" && historyGap &&
        <p role="status">The RPC could not provide the full timeline. <button type="button" disabled={olderState === "loading"}
          onClick={() => { setEarlier(null); setOlderState("idle"); setAttempt(attempt + 1); }}>Retry</button></p>}
      {activity.length > 0 && <ol>{activity.map((entry) => <li key={`${entry.signature}:${entry.status}`}>
        <span><strong>{entry.label}</strong>{entry.time !== null && <small>{date(entry.time)}</small>}</span>
        <TransactionLink signature={entry.signature} />
      </li>)}</ol>}
      {cursor && <Button className="timeline-load" variant="outline" disabled={olderState === "loading"} onClick={() => void loadEarlier()}>
        {olderState === "loading" ? "Loading earlier transactions…" : "Load earlier transactions"}
      </Button>}
      {olderState === "error" && <p role="alert">Earlier transactions could not be loaded. Try again.</p>}
    </section>
    <section className="invoice-terms" aria-label="Settlement terms">
      <h2>Settlement terms</h2>
      <dl className="detail-facts">
        <div><dt>Merchant</dt><dd><a href={explorer("address", invoice.merchant.toBase58())} target="_blank" rel="noreferrer">{shortKey(invoice.merchant)} <ExternalLink size={13} /></a></dd></div>
        <div><dt>Buyer</dt><dd><a href={explorer("address", invoice.buyer.toBase58())} target="_blank" rel="noreferrer">{shortKey(invoice.buyer)} <ExternalLink size={13} /></a></dd></div>
        <div><dt>Resolver</dt><dd><a href={explorer("address", invoice.resolver.toBase58())} target="_blank" rel="noreferrer">{shortKey(invoice.resolver)} <ExternalLink size={13} /></a></dd></div>
        <div><dt>Delivery window</dt><dd>{invoice.deliveryWindow / DAY} days after funding</dd></div>
        <div><dt>Review window</dt><dd>{invoice.reviewWindow / DAY} days after delivery</dd></div>
        <div><dt>Invoice address</dt><dd><a href={explorer("address", id)} target="_blank" rel="noreferrer">{id} <ExternalLink size={13} /></a></dd></div>
        <div><dt>Invoice commitment</dt><dd className="commitment">{invoice.commitment}</dd></div>
        {details?.description && <div><dt>Private description</dt><dd>{details.description}</dd></div>}
        {details?.lines && <div><dt>Private line items</dt><dd><ul>{details.lines.map((line, index) =>
          <li key={index}>{line.description} × {line.quantity} · <AmountDisplay amount={BigInt(line.unitBaseUnits)} /> each</li>)}</ul></dd></div>}
      </dl>
      <div className="detail-actions">
        <Button variant="outline" onClick={() => void copyLink()}><Copy size={16} /> Copy invoice link</Button>
        {details?.orderId && /^[a-f0-9]{64}$/.test(details.orderId) && <Button variant="outline" asChild>
          <Link href={`/dashboard/orders/#order-${details.orderId}`}>Open source sales order</Link>
        </Button>}
        <Button variant="outline" disabled={!hasCurrentTransaction} onClick={exportRecord}><Download size={16} /> Export ERP record</Button>
      </div>
      {details && <p className="detail-hint">The export includes private order details and the salt used to verify the commitment.</p>}
      {notice && <p className="detail-hint" role="status">{notice}</p>}
    </section>
  </div>;
}
