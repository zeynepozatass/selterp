"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey, SendTransactionError, type BlockhashWithExpiryBlockHeight } from "@solana/web3.js";
import bs58 from "bs58";
import { InvoiceForm, type InvoiceInput } from "@/components/invoice-form";
import { InvoicePageShell } from "@/components/invoice-page-shell";
import { PageBanner } from "@/components/page-banner";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/loading-state";
import { TransactionLink } from "@/components/ui/transaction-link";
import { useToast } from "@/components/ui/toast";
import { assertDevnetProgram, invoiceHref, loadInvoice, prepareInvoice, readPrivate, readableTransactionError, storageKey } from "@/lib/escrow";
import { issueOrderIntent, matchesOrder, orderInvoiceInput, readOrder, type Order } from "@/lib/orders";
import { useInvoiceProgram } from "@/lib/use-invoice-program";
import { useErp } from "@/components/erp-workspace";

type Submission = BlockhashWithExpiryBlockHeight & { address: string; signature: string; orderId?: string };

function readSubmission(key: string): Submission | null {
  const entry = JSON.parse(localStorage.getItem(key) ?? "null");
  return entry && typeof entry.address === "string" && typeof entry.signature === "string" &&
    typeof entry.blockhash === "string" && Number.isSafeInteger(entry.lastValidBlockHeight) ? entry : null;
}

export function CreateInvoicePage() {
  const router = useRouter();
  const orderId = useSearchParams().get("order");
  const { connection } = useConnection();
  const { publicKey, signTransaction } = useWallet();
  const { state: erp } = useErp(publicKey?.toBase58());
  const { program, configurationError } = useInvoiceProgram();
  const notify = useToast();
  const [pending, setPending] = useState<Submission | null>(null);
  const [stage, setStage] = useState("");
  const [problem, setProblem] = useState("");
  const [storageReady, setStorageReady] = useState(false);
  const [source, setSource] = useState<{ id: string; order: Order | null } | null>(null);
  const order = orderId && source?.id === orderId ? source.order : null;
  const working = useRef(false);
  const active = useRef(false);
  const pendingKey = program && publicKey ? `centerp:devnet:create:${program}:${publicKey}` : null;

  useEffect(() => {
    if (orderId && publicKey) setSource({ id: orderId, order: readOrder(publicKey, orderId) });
  }, [orderId, publicKey]);

  useEffect(() => {
    active.current = true;
    if (pendingKey) {
      try {
        setPending(readSubmission(pendingKey));
        setStorageReady(true);
      } catch {
        setProblem("Browser storage is unavailable. Enable storage to keep private invoice details and recover submitted transactions.");
      }
    }
    return () => { active.current = false; };
  }, [pendingKey]);

  async function check(submission: Submission, wait: boolean) {
    if (!program || !publicKey || !pendingKey) return;
    if (active.current) setStage("Checking Solana Devnet for confirmation…");
    const { address, signature, blockhash, lastValidBlockHeight } = submission;
    let result: "confirmed" | "failed" | "expired" | "pending" = "pending";
    if (wait) {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 20_000);
      try {
        const confirmation = await connection.confirmTransaction({
          signature, blockhash, lastValidBlockHeight, abortSignal: controller.signal,
        }, "confirmed");
        result = confirmation.value.err ? "failed" : "confirmed";
      } catch {
        // RPC timeouts and dropped subscriptions do not establish whether the transaction landed.
      } finally {
        window.clearTimeout(timeout);
      }
    }
    if (result === "pending") {
      const height = await connection.getBlockHeight("finalized");
      const { value: [status] } = await connection.getSignatureStatuses([signature], { searchTransactionHistory: true });
      if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") {
        result = status.err ? "failed" : "confirmed";
      } else if (!status && height > lastValidBlockHeight) {
        result = "expired";
      }
    }
    if (result === "pending") {
      if (active.current) setProblem("Confirmation is still pending. Check again before creating another invoice.");
      return;
    }
    const key = storageKey(program, publicKey, new PublicKey(address));
    if (result === "confirmed") {
      // Keep a usable receipt even if navigation or the next RPC read is delayed.
      const record = localStorage.getItem(key);
      if (record) localStorage.setItem(key, JSON.stringify({ ...JSON.parse(record), creationSignature: signature }));
      if (readSubmission(pendingKey)?.signature === signature) localStorage.removeItem(pendingKey);
      if (active.current) {
        notify({ tone: "success", message: "Invoice created on Solana Devnet.", signature });
        router.replace(invoiceHref(address, true));
      }
      return;
    }
    if (!submission.orderId) localStorage.removeItem(key);
    if (readSubmission(pendingKey)?.signature === signature) localStorage.removeItem(pendingKey);
    if (active.current) {
      setPending(null);
      setProblem(result === "expired"
        ? "The transaction expired before it was confirmed. You can submit the invoice again."
        : "The transaction failed on-chain. See the submitted transaction in Solana Explorer.");
      if (result === "failed") notify({ tone: "error", message: "Invoice creation failed on-chain.", signature });
    }
  }

  async function create(input: InvoiceInput) {
    if (!program || !publicKey || !signTransaction || !pendingKey || !storageReady || working.current || pending || (orderId && !order)) return;
    working.current = true;
    setProblem("");
    setStage("Preparing invoice and checking the Devnet program…");
    let submission: Submission | undefined;
    try {
      await assertDevnetProgram(connection, program);
      const details = order ? input.details : { ...input.details, companyId: erp.active };
      const { address, record, tx } = await prepareInvoice(program, publicKey, input, details, order ?? undefined);
      if (order) {
        const existing = await loadInvoice(connection, program, address);
        if (existing) {
          if (!(await matchesOrder(order, existing))) throw new Error("The on-chain invoice does not match the saved order.");
          if (!readPrivate(program, publicKey, address)) {
            localStorage.setItem(storageKey(program, publicKey, address), JSON.stringify(record));
          }
          if (active.current) router.replace(invoiceHref(existing.address));
          return;
        }
      }
      const block = await connection.getLatestBlockhash("confirmed");
      tx.feePayer = publicKey;
      tx.recentBlockhash = block.blockhash;
      if (!active.current) return;
      setStage("Approve the invoice in your wallet…");
      const signed = await signTransaction(tx);
      if (!active.current) return;
      if (!signed.signature) throw new Error("The wallet returned an unsigned transaction.");
      const bytes = signed.serialize();
      const existing = readSubmission(pendingKey);
      if (existing) {
        setPending(existing);
        setProblem("An invoice submission is awaiting confirmation. Check its status first.");
        return;
      }
      const entry = { ...block, address: address.toBase58(), signature: bs58.encode(signed.signature), orderId: order?.id };
      localStorage.setItem(storageKey(program, publicKey, address), JSON.stringify(record));
      localStorage.setItem(pendingKey, JSON.stringify(entry));
      submission = entry;
      setPending(entry);
      setStage("Submitting invoice to Solana Devnet…");
      try {
        await connection.sendRawTransaction(bytes, { preflightCommitment: "confirmed", maxRetries: 3 });
      } catch (cause) {
        if (cause instanceof SendTransactionError && /^Transaction simulation failed:/i.test(cause.transactionError.message)) {
          // An explicit preflight rejection occurs before the RPC broadcasts the transaction.
          if (!entry.orderId) localStorage.removeItem(storageKey(program, publicKey, address));
          if (readSubmission(pendingKey)?.signature === entry.signature) localStorage.removeItem(pendingKey);
          submission = undefined;
          if (active.current) setPending(null);
          const reason = cause.transactionError.message;
          throw new Error(/no record of a prior credit|insufficient funds|insufficient lamports/i.test(reason)
            ? "Add Devnet SOL to the merchant wallet to cover the invoice account rent and transaction fee."
            : reason);
        }
        // A request may reach the RPC even if its reply is lost. Check the known signature.
        await check(entry, false);
        return;
      }
      await check(entry, true);
    } catch (cause) {
      if (!active.current) return;
      if (!submission) throw new Error(readableTransactionError(cause));
      setProblem("Confirmation is unavailable. Check the submitted transaction again before retrying.");
    } finally {
      working.current = false;
      if (active.current) setStage("");
    }
  }

  async function retryConfirmation() {
    if (!pending || working.current) return;
    working.current = true;
    setProblem("");
    try {
      await check(pending, false);
    } catch {
      if (active.current) setProblem("Confirmation is unavailable. Try checking again.");
    } finally {
      working.current = false;
      if (active.current) setStage("");
    }
  }

  useEffect(() => {
    if (!order || !publicKey || !program || !signTransaction || !storageReady) return;
    const intent = issueOrderIntent(publicKey);
    try {
      if (sessionStorage.getItem(intent) !== order.id) return;
      sessionStorage.removeItem(intent);
      if (!pending) void create(orderInvoiceInput(order)).catch((cause) => setProblem(readableTransactionError(cause)));
    } catch (cause) {
      setProblem(readableTransactionError(cause));
    }
  });

  return <InvoicePageShell compact location="Create invoice">
    <PageBanner title="Create invoice" artwork="blue"
      description={order ? `Issue an invoice for order ${order.reference} · ${order.customer}.` : "Set the payment terms and sign with your merchant wallet."} />
    <section className="invoice-page-card" aria-label="Invoice details">
      {configurationError && <p className="ops-notice" role="status">{configurationError}</p>}
      {!configurationError && !signTransaction && <p className="connection-notice" role="status">Connect Phantom or Solflare to sign this invoice.</p>}
      {orderId && source?.id !== orderId ? <LoadingState label="Reading the saved order…" />
        : orderId && !order ? <div><p className="inline-error" role="alert">This order is unavailable in the connected wallet’s browser records.</p>
          <Button variant="outline" asChild><Link href="/dashboard/orders/">Back to sales orders</Link></Button></div>
        : <InvoiceForm key={orderId ?? "direct"} create={create} busy={!!stage} order={order ?? undefined}
          disabled={!storageReady || !program || !signTransaction || !!pending} />}
      {stage && <LoadingState label={stage} />}
      {problem && <p className="inline-error" role="alert">{problem}</p>}
      {pending && <div className="detail-actions">
        <TransactionLink className="explorer-line" signature={pending.signature} label="View submitted transaction" />
        <Button variant="outline" disabled={!!stage} onClick={() => void retryConfirmation()}>Check confirmation</Button>
      </div>}
    </section>
  </InvoicePageShell>;
}
