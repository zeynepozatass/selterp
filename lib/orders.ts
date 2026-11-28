import { Buffer } from "buffer";
import { PublicKey, type Connection } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { activityForStatus, DAY, hashDetails, invoiceAddress, loadActivity, type Invoice, type OrderLine } from "./escrow";

export type Order = {
  id: string; salt: string; created: number; reference: string; customer: string; description: string;
  buyer: string; resolver: string; deliveryDays: number; reviewDays: number; lines: OrderLine[];
  companyId?: string; customerId?: string;
};

const walletPrefix = (wallet: PublicKey) => `selterp:orders:v1:${wallet}:`;
const randomHex = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");

export function newOrder(data: Omit<Order, "id" | "salt" | "created">): Order {
  return { ...data, id: randomHex(), salt: randomHex(), created: Date.now() };
}

export function orderAmount(lines: OrderLine[]) {
  if (!lines.length) throw new Error("Add at least one order line.");
  let total = 0n;
  for (const { description, quantity, unitBaseUnits } of lines) {
    if (!description.trim() || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1_000_000 ||
      !/^[1-9]\d{0,19}$/.test(unitBaseUnits)) throw new Error("Each line needs a description, a whole quantity and a positive USDC unit price.");
    total += BigInt(quantity) * BigInt(unitBaseUnits);
  }
  if (total > (1n << 64n) - 1n) throw new Error("The order total is too large for a USDC invoice.");
  return total;
}

export function readOrder(wallet: PublicKey, id: string): Order | null {
  if (!/^[a-f0-9]{64}$/.test(id)) return null;
  try {
    const entry = JSON.parse(localStorage.getItem(walletPrefix(wallet) + id) ?? "null") as Order | null;
    if (entry?.id !== id || !/^[a-f0-9]{64}$/.test(entry.salt) || !Array.isArray(entry.lines) ||
      ![entry.reference, entry.customer, entry.description, entry.buyer, entry.resolver].every((value) => typeof value === "string") ||
      ![entry.created, entry.deliveryDays, entry.reviewDays].every(Number.isSafeInteger)) return null;
    orderAmount(entry.lines);
    return entry;
  } catch {
    return null;
  }
}

export function listOrders(wallet: PublicKey) {
  const prefix = walletPrefix(wallet);
  const orders: Order[] = [];
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index);
    if (!key?.startsWith(prefix)) continue;
    const order = readOrder(wallet, key.slice(prefix.length));
    if (order) orders.push(order);
  }
  return orders.sort((a, b) => b.created - a.created);
}

export function saveOrder(wallet: PublicKey, order: Order) {
  localStorage.setItem(walletPrefix(wallet) + order.id, JSON.stringify(order));
  window.dispatchEvent(new Event("selterp:orders-changed"));
}

export function orderInvoiceAddress(program: PublicKey, merchant: PublicKey, order: Order) {
  return invoiceAddress(program, merchant, Buffer.from(order.id, "hex"));
}

export function orderDetails({ reference, customer, description, lines, companyId, customerId }: Order) {
  return { reference, customer, description, lines, companyId, customerId };
}

export const issueOrderIntent = (wallet: PublicKey) => `selterp:issue-order:${wallet}`;

export function orderInvoiceInput(order: Order) {
  return {
    buyer: new PublicKey(order.buyer), resolver: new PublicKey(order.resolver), amount: orderAmount(order.lines),
    deliveryWindow: order.deliveryDays * DAY, reviewWindow: order.reviewDays * DAY, details: orderDetails(order),
  };
}

export async function matchesOrder(order: Order, invoice: Invoice) {
  return invoice.buyer.toBase58() === order.buyer && invoice.resolver.toBase58() === order.resolver &&
    invoice.amount === orderAmount(order.lines) && invoice.deliveryWindow === order.deliveryDays * DAY &&
    invoice.reviewWindow === order.reviewDays * DAY &&
    (await hashDetails(invoice.address, { ...orderDetails(order), salt: order.salt })).toString("hex") === invoice.commitment;
}

export async function reconcileInvoice(connection: Connection, program: PublicKey, invoice: Invoice) {
  const status = invoice.status;
  if (status !== "Released" && status !== "Refunded") return null;
  const proof = activityForStatus(status, await loadActivity(connection, program, invoice.address));
  if (!proof) return null;
  const recipient = status === "Released" ? invoice.merchant : invoice.buyer;
  const account = getAssociatedTokenAddressSync(invoice.mint, recipient);
  const transaction = await connection.getParsedTransaction(proof.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  if (!transaction?.meta || transaction.meta.err) return null;
  const index = transaction.transaction.message.accountKeys.findIndex(({ pubkey }) => pubkey.equals(account));
  const mint = invoice.mint.toBase58();
  const before = transaction.meta.preTokenBalances?.find((balance) => balance.accountIndex === index && balance.mint === mint);
  const after = transaction.meta.postTokenBalances?.find((balance) => balance.accountIndex === index && balance.mint === mint);
  if (!after) return null;
  const received = BigInt(after.uiTokenAmount.amount) - BigInt(before?.uiTokenAmount.amount ?? "0");
  if (received < invoice.amount) return null;
  return { ...proof, recipient: recipient.toBase58(), received };
}
