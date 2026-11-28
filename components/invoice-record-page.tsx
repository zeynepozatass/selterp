"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey, SendTransactionError, type BlockheightBasedTransactionConfirmationStrategy } from "@solana/web3.js";
import bs58 from "bs58";
import { CheckCircle2, FileQuestion } from "lucide-react";
import { InvoiceDetail } from "@/components/invoice-detail";
import { InvoicePageShell } from "@/components/invoice-page-shell";
import { PageBanner } from "@/components/page-banner";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { InvoiceSkeleton } from "@/components/invoice-skeleton";
import { TransactionLink } from "@/components/ui/transaction-link";
import { useToast } from "@/components/ui/toast";
import {
  availableActions, buildAction, invoiceHref, readPrivate, readableTransactionError, shortKey, watchInvoice, type Action, type Invoice,
} from "@/lib/escrow";
import { useInvoiceProgram } from "@/lib/use-invoice-program";

const confirmedMessage: Record<Action, string> = {
  fund: "USDC funding confirmed. The delivery window has started.",
  deliver: "Delivery confirmed. The buyer can now approve the release.",
  approve: "Release confirmed. The merchant has received the escrowed USDC.",
  dispute: "Dispute confirmed on Solana Devnet.",
  resolveRelease: "Release to the merchant confirmed.",
  resolveRefund: "Refund to the buyer confirmed.",
  timeout: "Timeout settlement confirmed on Solana Devnet.",
};

type Submission = BlockheightBasedTransactionConfirmationStrategy & { action: Action };
type TransactionState = { signature: string; label: string };
const unavailableInvoice = "This invoice is unavailable to the connected wallet. Check the address or switch to a wallet named on the invoice.";

function canView(invoice: Invoice | null, wallet: PublicKey) {
  return invoice && [invoice.merchant, invoice.buyer, invoice.resolver].some((key) => key.equals(wallet));
}

export function InvoiceRecordPage() {
  const params = useSearchParams();
  const id = params.get("invoice");
  return <InvoiceRecord key={id} id={id} justCreated={params.get("created") === "1"} />;
}

function InvoiceRecord({ id, justCreated }: { id: string | null; justCreated: boolean }) {
  const address = useMemo(() => {
    try { return id && id.length <= 44 ? new PublicKey(id) : null; }
    catch { return null; }
  }, [id]);
  const { connection } = useConnection();
  const { publicKey, signTransaction } = useWallet();
  const { program, configurationError } = useInvoiceProgram();
  const notify = useToast();
  const [record, setRecord] = useState<Invoice | null>(null);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [transaction, setTransaction] = useState<TransactionState>();
  const [pending, setPending] = useState<Submission | null>(null);
  const [stage, setStage] = useState("");
  const writing = useRef(false);
  const watcher = useRef<ReturnType<typeof watchInvoice> | null>(null);

  const synchronize = useCallback(async (minContextSlot?: number) => {
    const watch = watcher.current;
    if (!watch || !publicKey) return;
    try {
      const invoice = await watch.refresh(minContextSlot);
      if (watcher.current === watch) setLoadError(canView(invoice, publicKey) ? "" : unavailableInvoice);
    } catch (cause) {
      if (watcher.current === watch) setLoadError(readableTransactionError(cause));
    } finally {
      if (watcher.current === watch) setLoading(false);
    }
  }, [publicKey]);

  useEffect(() => {
    if (!program || !publicKey || !address) return;
    const watch = watchInvoice(connection, program, address, (invoice) => {
      const allowed = canView(invoice, publicKey);
      setRecord(allowed ? invoice : null);
      setLoadError(allowed ? "" : unavailableInvoice);
      setLoading(false);
    });
    watcher.current = watch;
    let reading = false;
    async function syncVisible() {
      if (document.visibilityState !== "visible" || reading) return;
      reading = true;
      try { await synchronize(); }
      finally { reading = false; }
    }
    void synchronize();
    const timer = window.setInterval(() => void syncVisible(), 12_000);
    document.addEventListener("visibilitychange", syncVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", syncVisible);
      watcher.current = null;
      watch.close();
    };
  }, [address, connection, program, publicKey, synchronize]);

  const invoice = record?.address.equals(address ?? PublicKey.default) ? record : null;
  const isMerchant = !!invoice && !!publicKey?.equals(invoice.merchant);
  const details = program && invoice && isMerchant ? readPrivate(program, invoice.merchant, invoice.address) : null;
  const created = justCreated ? details?.creationSignature : undefined;
  const title = details?.reference || (invoice ? `Invoice ${shortKey(invoice.address)}` : "Invoice details");
  const unavailable = configurationError || (!address ? "Open a valid invoice link from the dashboard." : "");

  async function confirm(submission: Submission, wait: boolean, watch: NonNullable<typeof watcher.current>) {
    const { signature, action, blockhash, lastValidBlockHeight } = submission;
    let outcome: { slot: number; failed: boolean } | undefined;
    if (wait) {
      try {
        const confirmation = await connection.confirmTransaction({
          signature, blockhash, lastValidBlockHeight, abortSignal: AbortSignal.timeout(20_000),
        }, "confirmed");
        outcome = { slot: confirmation.context.slot, failed: !!confirmation.value.err };
      } catch {
        // A stalled subscription or RPC response can be checked using the submitted signature.
      }
    }
    let expired = false;
    if (!outcome) {
      const height = await connection.getBlockHeight("finalized");
      const { value: [status] } = await connection.getSignatureStatuses([signature], { searchTransactionHistory: true });
      if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") {
        outcome = { slot: status.slot, failed: !!status.err };
      } else {
        expired = !status && height > lastValidBlockHeight;
      }
    }
    if (watcher.current !== watch) return;
    if (!outcome && !expired) {
      setActionError("Confirmation is pending. Check the submitted transaction before trying again.");
      return;
    }
    setPending(null);
    if (!outcome || outcome.failed) {
      const message = expired ? "The transaction expired. Check the latest invoice status before signing again."
        : "The transaction failed on-chain. View the transaction in Solana Explorer for details.";
      setTransaction({ signature, label: expired ? "Expired transaction" : "Failed transaction" });
      setActionError(message);
      notify({ tone: "error", message, signature });
      await synchronize();
      return;
    }
    setTransaction({ signature, label: "Confirmed transaction" });
    notify({ tone: "success", message: confirmedMessage[action], signature });
    await synchronize(outcome.slot);
  }

  async function run(action: Action) {
    const watch = watcher.current;
    if (!watch || !program || !publicKey || !signTransaction || !invoice || writing.current || pending) return;
    writing.current = true;
    setBusy(true);
    setActionError("");
    setStage("Checking the current invoice…");
    let submitted = false;
    try {
      const latest = await watch.refresh();
      if (watcher.current !== watch) return;
      if (!latest || !availableActions(latest, publicKey, Date.now() / 1000).some((candidate) => candidate.action === action)) {
        throw new Error("The invoice has changed. Review its current status before continuing.");
      }
      const block = await connection.getLatestBlockhash("confirmed");
      if (watcher.current !== watch) return;
      setStage("Approve the transaction in your wallet…");
      const tx = buildAction(program, latest, publicKey, action);
      tx.feePayer = publicKey;
      tx.recentBlockhash = block.blockhash;
      const signed = await signTransaction(tx);
      if (watcher.current !== watch) return;
      if (!signed.signature) throw new Error("The wallet returned an unsigned transaction.");
      const bytes = signed.serialize();
      const signature = bs58.encode(signed.signature);
      const submission = { ...block, signature, action };
      submitted = true;
      setPending(submission);
      setTransaction({ signature, label: "Submitted transaction" });
      setStage("Waiting for Solana confirmation…");
      try {
        await connection.sendRawTransaction(bytes, { preflightCommitment: "confirmed", maxRetries: 3 });
      } catch (cause) {
        if (cause instanceof SendTransactionError && /^Transaction simulation failed:/i.test(cause.transactionError.message)) {
          submitted = false;
          if (watcher.current === watch) { setPending(null); setTransaction(undefined); }
          throw cause;
        }
        await confirm(submission, false, watch);
        return;
      }
      await confirm(submission, true, watch);
    } catch (cause) {
      if (watcher.current === watch) {
        setActionError(submitted ? "Confirmation is unavailable. Check the submitted transaction again." : readableTransactionError(cause));
        await synchronize();
      }
    } finally {
      writing.current = false;
      if (watcher.current === watch) { setBusy(false); setStage(""); }
    }
  }

  async function checkPending() {
    const watch = watcher.current;
    if (!watch || !pending || writing.current) return;
    writing.current = true;
    setBusy(true);
    setActionError("");
    setStage("Checking Solana confirmation…");
    try {
      await confirm(pending, false, watch);
    } catch {
      if (watcher.current === watch) setActionError("Confirmation is unavailable. Try checking again.");
    } finally {
      writing.current = false;
      if (watcher.current === watch) { setBusy(false); setStage(""); }
    }
  }

  return <InvoicePageShell location="Invoice record">
    <PageBanner title={title} artwork="blue" description="USDC settlement on Solana Devnet" />
    {created && invoice && <aside className="invoice-created" role="status">
      <CheckCircle2 size={21} aria-hidden="true" />
      <div><strong>Invoice created</strong><p>The transaction is confirmed. Share the invoice with the buyer so they can fund escrow.</p>
        <div className="invoice-created-links">
          <Link href={invoiceHref(invoice.address)}>Open invoice link</Link>
          <TransactionLink signature={created} label="View creation transaction" />
        </div>
      </div>
    </aside>}
    <section className={invoice && program ? "invoice-record-content" : "invoice-page-card"} aria-label="Invoice record">
      {(unavailable || (loadError && invoice)) && <div className="invoice-load-error">
        <p className={configurationError && unavailable === configurationError ? "ops-notice" : "connection-notice"}
          role="alert">{unavailable || loadError}</p>
        {!unavailable && <Button variant="outline" disabled={loading} onClick={() => void synchronize()}>Reload invoice</Button>}
      </div>}
      {!unavailable && loading && <InvoiceSkeleton />}
      {!unavailable && !loading && !invoice && loadError && <EmptyState icon={FileQuestion} title="Invoice unavailable" description={loadError}>
        <Button variant="outline" onClick={() => { setLoading(true); void synchronize(); }}>Retry invoice</Button>
      </EmptyState>}
      {invoice && program && <InvoiceDetail key={invoice.address.toBase58()} program={program} actor={publicKey}
        connection={connection} busy={busy} canTransact={!!signTransaction && !loading && !loadError && !pending} run={run}
        error={signTransaction ? actionError : "Connect a wallet that can sign transactions to take action."}
        stage={stage} transaction={transaction} checkPending={pending ? checkPending : undefined} invoice={invoice} />}
    </section>
  </InvoicePageShell>;
}
