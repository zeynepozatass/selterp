import { Buffer } from "buffer";
import bs58 from "bs58";
import {
  PublicKey, SendTransactionError, SystemProgram, SYSVAR_RENT_PUBKEY, Transaction, TransactionInstruction,
  type AccountInfo, type AccountMeta, type Connection,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID,
} from "@solana/spl-token";

import { assertDevnet } from "./solana";
export { RPC_URL } from "./solana";
export const MINT = new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
export const DAY = 86_400;
export const STATUSES = ["Awaiting funding", "Funded", "Delivered", "Released", "Refunded", "Disputed"] as const;
export type Status = typeof STATUSES[number];
export type Action = "fund" | "deliver" | "dispute" | "approve" | "resolveRelease" | "resolveRefund" | "timeout";
export type ActionLabel = { action: Action; label: string; danger?: boolean };
export type Invoice = {
  address: PublicKey; merchant: PublicKey; buyer: PublicKey; resolver: PublicKey; mint: PublicKey;
  commitment: string; amount: bigint; created: number; deadline: number;
  deliveryWindow: number; reviewWindow: number; status: Status;
};
export type OrderLine = { description: string; quantity: number; unitBaseUnits: string; itemId?: string };
export type PrivateInvoice = {
  reference: string; customer: string; description: string; salt: string;
  lines?: OrderLine[]; orderId?: string; companyId?: string; customerId?: string;
};
export type Activity = { signature: string; label: string; status: Status; time: number | null };
export type SettlementReceipt = { status: "Released" | "Refunded"; signature: string };

const ACCOUNT_SIZE = 254;
const PARTY_OFFSETS = [8, 40]; // Merchant and buyer in the Invoice account.
const RESOLVER_OFFSET = 72;
const DISCRIMINATORS = {
  invoice: "33c2fa72066812a4",
  create: "9aaa1f8786649c92",
  fund: "d8febd6b57aa9af0",
  deliver: "f076bc8e40556b12",
  dispute: "29f30133965ff649",
  approve: "3ffe9a2d952050ec",
  refund: "0260b7fb3fd02e2e",
  releaseAfterReview: "a6fa0368575d858e",
  resolve: "e706ca0660670ce6",
} as const;
const TRANSITIONS = {
  create: { status: "Awaiting funding", label: "Invoice created" },
  fund: { status: "Funded", label: "Escrow funded" },
  deliver: { status: "Delivered", label: "Delivery marked" },
  dispute: { status: "Disputed", label: "Dispute opened" },
  approve: { status: "Released", label: "Buyer approved release" },
  resolveRelease: { status: "Released", label: "Resolver released funds" },
  resolveRefund: { status: "Refunded", label: "Resolver refunded funds" },
  refund: { status: "Refunded", label: "Timeout refund" },
  releaseAfterReview: { status: "Released", label: "Review expired, funds released" },
} satisfies Record<string, { status: Status; label: string }>;

export function invoiceStatusLabel(status: Status) {
  return status === "Awaiting funding" ? "Open" : status;
}

export function getProgramId() {
  const configured = process.env.NEXT_PUBLIC_SELTERP_PROGRAM_ID?.trim() || process.env.NEXT_PUBLIC_CENTERP_PROGRAM_ID?.trim();
  return configured ? new PublicKey(configured) : null;
}

export async function assertDevnetProgram(connection: Connection, program: PublicKey) {
  await assertDevnet(connection);
  const account = await connection.getAccountInfo(program, "confirmed");
  if (!account?.executable) throw new Error("The Selterp program is not deployed at this Devnet address.");
}

export function parseUsdc(input: string) {
  const match = input.trim().match(/^(\d{1,14})(?:\.(\d{1,6}))?$/);
  if (!match) throw new Error("Enter a USDC amount with up to six decimal places.");
  const amount = BigInt(match[1]) * 1_000_000n + BigInt((match[2] ?? "").padEnd(6, "0"));
  if (amount < 1n || amount > 18_446_744_073_709_551_615n) throw new Error("Enter a valid positive USDC amount.");
  return amount;
}

export function formatUsdc(amount: bigint) {
  const whole = (amount / 1_000_000n).toLocaleString("en-US");
  const fraction = (amount % 1_000_000n).toString().padStart(6, "0").replace(/0{1,4}$/, "");
  return `${whole}.${fraction}`;
}

export function shortKey(key: PublicKey | string) {
  const value = key.toString();
  return `${value.slice(0, 5)}…${value.slice(-4)}`;
}

export function explorer(kind: "tx" | "address", id: string) {
  return `https://explorer.solana.com/${kind}/${encodeURIComponent(id)}?cluster=devnet`;
}

export function invoiceHref(address: PublicKey | string, created = false) {
  return `/dashboard/invoice/?invoice=${encodeURIComponent(address.toString())}${created ? "&created=1" : ""}`;
}

export function readableTransactionError(cause: unknown) {
  const transaction = cause instanceof SendTransactionError ? cause.transactionError : null;
  const message = transaction ? [transaction.message, ...(transaction.logs ?? [])].join("\n") : (cause instanceof Error ? cause.message : String(cause));
  if (/user (?:rejected|declined|denied)|signature was declined|^rejected$|declined the request/i.test(message)) return "The wallet request was declined. Try again when ready.";
  if (/accountnotinitialized|account.*not initialized|required.*not initialized/i.test(message)) return "The buyer needs a Devnet USDC token account with enough USDC to fund the invoice.";
  if (/no record of a prior credit|insufficient lamports|insufficient funds for rent|insufficient funds for fee/i.test(message)) return "Add Devnet SOL to cover the transaction fee and account rent.";
  if (/insufficient funds|InsufficientVault/i.test(message)) return "The token account has insufficient Devnet USDC for this transaction.";
  if (/InvalidStatus|wrong state|already in use/i.test(message)) return "The invoice has changed. Reload it to see the current actions.";
  if (/WindowClosed|window has closed|WindowStillOpen|window is still open/i.test(message)) return "The timing rules have changed which actions are available. Reload the invoice and check its deadline.";
  if (/Error Code: Unauthorized|signing wallet cannot perform|^Unauthorized$/i.test(message)) return "Switch to the wallet assigned to perform this action.";
  if (/block height exceeded|blockhash not found/i.test(message)) return "The transaction expired. Refresh the invoice before retrying.";
  if (/\b429\b|too many requests|rate limit/i.test(message)) return "The Devnet connection is busy. Wait a moment and try again.";
  if (/\b40[13]\b|invalid api key/i.test(message)) return "The Devnet RPC refused access. Check the configured RPC endpoint.";
  if (/fetch failed|failed to fetch|load failed|networkerror|timeout|timed out|aborted|\b50[0234]\b/i.test(message)) return "The Devnet connection is unavailable. Check your connection and try again.";
  if (transaction || /^Transaction simulation failed/i.test(message)) return "Solana rejected the transaction. Check the wallet balance and invoice status before retrying.";
  return message.replace(/https?:\/\/[^\s]+/gi, "the configured endpoint");
}

export function invoiceAddress(program: PublicKey, merchant: PublicKey, id: Buffer) {
  return PublicKey.findProgramAddressSync([Buffer.from("invoice"), merchant.toBuffer(), id], program)[0];
}

export function vaultAddress(program: PublicKey, invoice: PublicKey) {
  return PublicKey.findProgramAddressSync([Buffer.from("vault"), invoice.toBuffer()], program)[0];
}

function tag(key: keyof typeof DISCRIMINATORS) {
  return Buffer.from(DISCRIMINATORS[key], "hex");
}

export function decodeInvoice(address: PublicKey, data: Buffer): Invoice {
  if (data.length !== ACCOUNT_SIZE || !data.subarray(0, 8).equals(tag("invoice"))) {
    throw new Error("Unknown Selterp invoice account layout.");
  }
  const status = STATUSES[data[252]];
  if (!status) throw new Error("Unknown Selterp invoice status.");
  const deadlineOffsets = { Funded: 216, Delivered: 224, Disputed: 232 } as const;
  const deadlineOffset = status === "Funded" || status === "Delivered" || status === "Disputed"
    ? deadlineOffsets[status] : null;
  return {
    address, merchant: new PublicKey(data.subarray(8, 40)),
    buyer: new PublicKey(data.subarray(40, 72)), resolver: new PublicKey(data.subarray(72, 104)),
    mint: new PublicKey(data.subarray(104, 136)),
    commitment: data.subarray(168, 200).toString("hex"), amount: data.readBigUInt64LE(200),
    created: Number(data.readBigInt64LE(208)), deadline: deadlineOffset ? Number(data.readBigInt64LE(deadlineOffset)) : 0,
    deliveryWindow: data.readUInt32LE(240), reviewWindow: data.readUInt32LE(244), status,
  };
}

export async function loadInvoices(connection: Connection, program: PublicKey, wallet: PublicKey, options: { minContextSlot?: number; includeDisputes?: boolean } = {}) {
  const offsets = options.includeDisputes ? [...PARTY_OFFSETS, RESOLVER_OFFSET] : PARTY_OFFSETS;
  const matches = await Promise.all(offsets.map((offset) => connection.getProgramAccounts(program, {
    commitment: "confirmed",
    minContextSlot: options.minContextSlot,
    filters: [{ dataSize: ACCOUNT_SIZE }, { memcmp: { offset: 0, bytes: bs58.encode(tag("invoice")) } },
      { memcmp: { offset, bytes: wallet.toBase58() } }],
  })));
  const unique = new Map<string, Invoice>();
  for (const { pubkey, account } of matches.flat()) {
    const invoice = decodeInvoiceAccount(program, pubkey, account);
    if (invoice && (wallet.equals(invoice.merchant) || wallet.equals(invoice.buyer) ||
      (options.includeDisputes && invoice.status === "Disputed" && wallet.equals(invoice.resolver)))) {
      unique.set(pubkey.toBase58(), invoice);
    }
  }
  return [...unique.values()].sort((a, b) => b.created - a.created || a.address.toBase58().localeCompare(b.address.toBase58()));
}

function decodeInvoiceAccount(program: PublicKey, address: PublicKey, account: AccountInfo<Buffer> | null) {
  if (!account?.owner.equals(program)) return null;
  const data = Buffer.from(account.data);
  const invoice = decodeInvoice(address, data);
  const id = data.subarray(136, 168);
  return invoice.mint.equals(MINT) && invoiceAddress(program, invoice.merchant, id).equals(address) ? invoice : null;
}

export async function loadInvoice(connection: Connection, program: PublicKey, address: PublicKey, minContextSlot?: number) {
  const account = await connection.getAccountInfo(address, { commitment: "confirmed", minContextSlot });
  return decodeInvoiceAccount(program, address, account);
}

export async function loadDueInvoices(connection: Connection, program: PublicKey, now: number) {
  const active: Status[] = ["Funded", "Delivered", "Disputed"];
  const matches = await Promise.all(active.map((status) => connection.getProgramAccounts(program, {
    commitment: "confirmed",
    filters: [
      { dataSize: ACCOUNT_SIZE },
      { memcmp: { offset: 0, bytes: bs58.encode(tag("invoice")) } },
      { memcmp: { offset: 252, bytes: bs58.encode(Uint8Array.of(STATUSES.indexOf(status))) } },
    ],
  })));
  return matches.flat().flatMap(({ pubkey, account }) => {
    const invoice = decodeInvoiceAccount(program, pubkey, account);
    return invoice && active.includes(invoice.status) && invoice.deadline > 0 && invoice.deadline <= now ? [invoice] : [];
  });
}

export function watchInvoice(connection: Connection, program: PublicKey, address: PublicKey, onUpdate: (invoice: Invoice | null) => void) {
  let current: { slot: number; invoice: Invoice | null } | undefined;
  let closed = false;

  function accept(account: AccountInfo<Buffer> | null, slot: number) {
    if (closed || (current && slot < current.slot)) return;
    const invoice = decodeInvoiceAccount(program, address, account);
    const changed = !current || invoice?.status !== current.invoice?.status || invoice?.deadline !== current.invoice?.deadline;
    current = { slot, invoice };
    if (changed) onUpdate(invoice);
  }

  // Read and subscription results share a slot watermark so a lagging RPC cannot undo a transition.
  const subscription = connection.onAccountChange(address, (account, { slot }) => {
    try { accept(account, slot); } catch { /* The next HTTP read will surface a decoding error. */ }
  }, "confirmed");

  return {
    async refresh(minContextSlot?: number) {
      const previous = current;
      const floor = Math.max(minContextSlot ?? 0, current?.slot ?? 0);
      const { value, context } = await connection.getAccountInfoAndContext(address, {
        commitment: "confirmed", minContextSlot: floor || undefined,
      });
      if (previous === current || context.slot !== current?.slot) accept(value, context.slot);
      return current?.invoice ?? null;
    },
    close() {
      closed = true;
      void connection.removeAccountChangeListener(subscription).catch(() => {});
    },
  };
}

export function activityForStatus(status: Status, activity: Activity[]) {
  return activity.find((entry) => entry.status === status);
}

export async function loadActivityPage(connection: Connection, program: PublicKey, address: PublicKey, before?: string) {
  const activity: Activity[] = [];
  let incomplete = false;
  // Bound each read. Older account signatures remain reachable through the cursor.
  for (let page = 0; page < 3; page++) {
    const recent = await connection.getSignaturesForAddress(address, { before, limit: 12 }, "confirmed");
    const valid = recent.filter((item) => !item.err);
    const transactions = valid.length ? await connection.getParsedTransactions(
      valid.map((item) => item.signature), { commitment: "confirmed", maxSupportedTransactionVersion: 0 },
    ) : [];
    transactions.forEach((transaction, index) => {
      if (!transaction?.meta) { incomplete = true; return; }
      if (transaction.meta.err) return;
      for (const ix of [...transaction.transaction.message.instructions].reverse()) {
        if (!("data" in ix) || !ix.programId.equals(program) || !ix.accounts[0]?.equals(address)) continue;
        const bytes = bs58.decode(ix.data);
        const name = (Object.keys(DISCRIMINATORS) as (keyof typeof DISCRIMINATORS)[]).find(
          (key) => key !== "invoice" && Buffer.from(bytes.subarray(0, 8)).equals(tag(key)),
        );
        if (!name || name === "invoice") continue;
        const transition = TRANSITIONS[name === "resolve" ? (bytes[8] === 1 ? "resolveRelease" : "resolveRefund") : name];
        activity.push({ ...transition, signature: valid[index].signature, time: valid[index].blockTime ?? null });
      }
    });
    if (activityForStatus("Awaiting funding", activity)) return { activity, incomplete, nextBefore: undefined };
    if (recent.length < 12) return { activity, incomplete, nextBefore: undefined };
    before = recent.at(-1)?.signature;
  }
  return { activity, incomplete, nextBefore: before };
}

export async function loadActivity(connection: Connection, program: PublicKey, address: PublicKey) {
  return (await loadActivityPage(connection, program, address)).activity;
}

function account(pubkey: PublicKey, isWritable = false, isSigner = false): AccountMeta {
  return { pubkey, isWritable, isSigner };
}

function instruction(programId: PublicKey, keys: AccountMeta[], data: Buffer) {
  return new TransactionInstruction({ programId, keys, data });
}

export async function prepareInvoice(program: PublicKey, merchant: PublicKey, terms: {
  buyer: PublicKey; resolver: PublicKey; amount: bigint; deliveryWindow: number; reviewWindow: number;
}, details: Omit<PrivateInvoice, "salt">, order?: { id: string; salt: string }) {
  const { buyer, resolver, amount, deliveryWindow, reviewWindow } = terms;
  if (![buyer, resolver].every((key) => !key.equals(PublicKey.default) && PublicKey.isOnCurve(key.toBytes()))
    || buyer.equals(merchant) || resolver.equals(merchant) || buyer.equals(resolver)) {
    throw new Error("Merchant, buyer, and resolver must be three distinct wallets.");
  }
  if (order && [order.id, order.salt].some((value) => !/^[a-f0-9]{64}$/.test(value))) throw new Error("The saved order identifier is invalid.");
  const id = order ? Buffer.from(order.id, "hex") : Buffer.from(crypto.getRandomValues(new Uint8Array(32)));
  const salt = order?.salt ?? Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
  const address = invoiceAddress(program, merchant, id);
  const record: PrivateInvoice = { ...details, salt, ...(order ? { orderId: order.id } : {}) };
  const commitment = await hashDetails(address, record);
  const numbers = Buffer.alloc(16);
  numbers.writeBigUInt64LE(amount);
  numbers.writeUInt32LE(deliveryWindow, 8);
  numbers.writeUInt32LE(reviewWindow, 12);
  const data = Buffer.concat([tag("create"), id, commitment, buyer.toBuffer(), resolver.toBuffer(), numbers]);
  const tx = new Transaction().add(instruction(program, [
    account(address, true), account(merchant, true, true), account(MINT), account(SystemProgram.programId),
  ], data));
  return { address, record, tx };
}

export async function hashDetails(address: PublicKey, record: PrivateInvoice) {
  const fields = [address.toBase58(), record.salt, record.reference, record.customer, record.description];
  const preimage = JSON.stringify(record.companyId ? [
    "selterp-erp-v2", ...fields, record.companyId, record.customerId ?? null,
    record.lines?.map((line) => [line.description, line.quantity, line.unitBaseUnits, line.itemId ?? null]) ?? null,
  ] : record.lines
    ? ["selterp-order-v1", ...fields, record.lines.map((line) => [line.description, line.quantity, line.unitBaseUnits])]
    : ["centerp-invoice-v1", ...fields]);
  const bytes = new Uint8Array(new TextEncoder().encode(preimage));
  return Buffer.from(await crypto.subtle.digest("SHA-256", bytes));
}

export function availableActions(invoice: Invoice, actor: PublicKey, now: number): ActionLabel[] {
  const { status, buyer, merchant, resolver, deadline } = invoice;
  if (status === "Awaiting funding" && actor.equals(buyer)) return [{ action: "fund", label: "Fund Escrow" }];
  if (!deadline) return [];
  if (now >= deadline) return [{
    action: "timeout",
    label: status === "Delivered" ? "Release after review" : "Claim timeout refund",
  }];
  if (status === "Funded" && actor.equals(merchant)) return [{ action: "deliver", label: "Mark as Delivered" }];
  if (status === "Delivered" && actor.equals(buyer)) return [
    { action: "approve", label: "Approve & Release" }, { action: "dispute", label: "Open dispute", danger: true },
  ];
  if (status === "Disputed" && actor.equals(resolver)) return [
    { action: "resolveRelease", label: "Release to merchant" }, { action: "resolveRefund", label: "Refund buyer", danger: true },
  ];
  return [];
}

export function buildAction(program: PublicKey, invoice: Invoice, actor: PublicKey, action: Action) {
  const { address, buyer, merchant, mint, status } = invoice;
  const vault = vaultAddress(program, address);
  const tx = new Transaction();
  if (action === "fund") {
    const source = getAssociatedTokenAddressSync(mint, buyer);
    return tx.add(instruction(program, [
      account(address, true), account(actor, true, true), account(vault, true), account(source, true),
      account(mint), account(TOKEN_PROGRAM_ID), account(SystemProgram.programId), account(SYSVAR_RENT_PUBKEY),
    ], tag(action)));
  }
  if (action === "deliver" || action === "dispute") {
    return tx.add(instruction(program, [account(address, true), account(actor, false, true)], tag(action)));
  }
  const refund = action === "resolveRefund" || (action === "timeout" && status !== "Delivered");
  const payee = refund ? buyer : merchant;
  const destination = getAssociatedTokenAddressSync(mint, payee);
  const data = action === "approve" ? tag("approve")
    : action === "timeout" ? tag(refund ? "refund" : "releaseAfterReview")
      : Buffer.concat([tag("resolve"), Buffer.from([action === "resolveRelease" ? 1 : 0])]);
  return tx.add(
    createAssociatedTokenAccountIdempotentInstruction(actor, destination, payee, mint),
    instruction(program, [
      account(address, true), account(actor, false, true), account(vault, true), account(destination, true),
      account(mint), account(buyer, true), account(TOKEN_PROGRAM_ID),
    ], data),
  );
}

export function storageKey(program: PublicKey, merchant: PublicKey, address: PublicKey) {
  return `centerp:devnet:${program}:${merchant}:${address}`;
}

export function readPrivate(program: PublicKey, merchant: PublicKey, address: PublicKey): (PrivateInvoice & { creationSignature?: string }) | null {
  try {
    const record = JSON.parse(localStorage.getItem(storageKey(program, merchant, address)) ?? "null");
    if (record && ["reference", "customer", "description", "salt"].every((key) => typeof record[key] === "string")) {
      if (record.lines !== undefined && (!Array.isArray(record.lines) || !record.lines.every((line: OrderLine) =>
        line && typeof line.description === "string" && Number.isSafeInteger(line.quantity) &&
        typeof line.unitBaseUnits === "string" && /^[1-9]\d{0,19}$/.test(line.unitBaseUnits)))) return null;
      return record;
    }
  } catch {
    // Public invoice data stays available if browser storage is unavailable.
  }
  return null;
}

export function settlementReceipt(invoice: Invoice, activity: Activity[]): SettlementReceipt | null {
  const { status } = invoice;
  if (status !== "Released" && status !== "Refunded") return null;
  const transaction = activityForStatus(status, activity);
  return transaction ? { status, signature: transaction.signature } : null;
}

export function saveReceipt(program: PublicKey, invoice: Invoice, receipt: SettlementReceipt) {
  const key = storageKey(program, invoice.merchant, invoice.address);
  const record = readPrivate(program, invoice.merchant, invoice.address);
  if (record) localStorage.setItem(key, JSON.stringify({ ...record, settlement: receipt }));
}
