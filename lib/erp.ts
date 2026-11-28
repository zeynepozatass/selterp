import { PublicKey } from "@solana/web3.js";
import { parseUsdc } from "./escrow";

export type Company = { id: string; name: string; legalName: string; email: string };
export type Contact = { id: string; role: "Customer" | "Supplier"; name: string; wallet: string; email: string };
export type StockLine = { item: string; quantity: number };
export type PurchaseLine = StockLine & { price: string };
export type DirectPayment = { signature: string; recipient: string; amount: string; lastValidBlockHeight: number; confirmedAt?: number };
export type Purchase = { id: string; reference: string; supplier: string; warehouse: string; lines: PurchaseLine[]; received: boolean; payment?: DirectPayment };
export type WorkOrder = { id: string; reference: string; warehouse: string; inputs: StockLine[]; output: StockLine; completed: boolean };
export type Employee = { id: string; name: string; position: string; wallet: string };
export type Payroll = { id: string; employee: string; period: string; amount: string; paid: boolean; payment?: DirectPayment };
export type Movement = StockLine & { id: string; at: number; warehouse: string; source: string };
export type Quote = { id: string; at: number; from: "TRY" | "USDC"; input: string; output: string; rate: string };
export type Operations = {
  contacts: Contact[];
  items: { id: string; sku: string; name: string }[];
  warehouses: { id: string; name: string }[];
  purchases: Purchase[];
  work: WorkOrder[];
  employees: Employee[];
  payroll: Payroll[];
  movements: Movement[];
  quotes: Quote[];
  dispatched: string[];
};
export type Erp = { active: string; companies: Company[]; records: Record<string, Operations> };

export const defaultCompany = "default";
const emptyOperations = (): Operations => ({
  contacts: [], items: [], warehouses: [], purchases: [], work: [], employees: [], payroll: [], movements: [], quotes: [], dispatched: [],
});

export function newErp(): Erp {
  return {
    active: defaultCompany,
    companies: [{ id: defaultCompany, name: "My workspace", legalName: "", email: "" }],
    records: { [defaultCompany]: emptyOperations() },
  };
}
const storageKey = (wallet: string) => `selterp:erp:v1:${wallet}`;
export const erpChanged = "selterp:erp-changed";

export function readErp(wallet: string): Erp {
  const raw = localStorage.getItem(storageKey(wallet));
  if (!raw) return newErp();
  const erp = JSON.parse(raw) as Erp;
  const lists = Object.keys(emptyOperations()) as (keyof Operations)[];
  if (!erp || !Array.isArray(erp.companies) || !erp.records ||
    !erp.companies.some((company) => company?.id === erp.active) ||
    !erp.companies.every((company) => company && lists.every((key) => Array.isArray(erp.records[company.id]?.[key])))) {
    throw new Error("The saved workspace data is invalid.");
  }
  return erp;
}

export async function updateErp(wallet: string, edit: (erp: Erp) => void) {
  function save() {
    const erp = readErp(wallet);
    edit(erp);
    localStorage.setItem(storageKey(wallet), JSON.stringify(erp));
    window.dispatchEvent(new Event(erpChanged));
    return erp;
  }
  return navigator.locks ? navigator.locks.request(storageKey(wallet), save) : save();
}

export function companyProfile(erp: Erp, fields: Omit<Company, "id">, create: boolean) {
  const name = required(fields.name, "workspace name");
  if (create) {
    const id = crypto.randomUUID();
    erp.companies.push({ ...fields, name, id });
    erp.records[id] = emptyOperations();
    erp.active = id;
  } else {
    Object.assign(findRecord(erp.companies, erp.active, "workspace"), { ...fields, name });
  }
}

export function required(value: string, label: string) {
  const clean = value.trim();
  if (!clean || clean.length > 150) throw new Error(`Enter a valid ${label} (up to 150 characters).`);
  return clean;
}

export function walletAddress(value: string) {
  const key = new PublicKey(required(value, "wallet address"));
  if (key.equals(PublicKey.default) || !PublicKey.isOnCurve(key.toBytes())) throw new Error("Enter a Solana wallet address.");
  return key.toBase58();
}

export function findRecord<T extends { id: string }>(rows: T[], id: string, label: string): T {
  const record = rows.find((row) => row.id === id);
  if (!record) throw new Error(`Select an existing ${label}.`);
  return record;
}

export function balance(operations: Operations, warehouse: string, item: string) {
  return operations.movements.reduce((sum, movement) =>
    movement.warehouse === warehouse && movement.item === item ? sum + movement.quantity : sum, 0);
}

export function inventoryChange(operations: Operations, warehouse: string, deltas: StockLine[], source: string) {
  findRecord(operations.warehouses, warehouse, "warehouse");
  const pending = new Map<string, number>();
  const movements = deltas.map(({ item, quantity }) => {
    findRecord(operations.items, item, "item");
    if (!Number.isSafeInteger(quantity) || !quantity || Math.abs(quantity) > 1_000_000) throw new Error("Use whole quantities between 1 and 1,000,000.");
    const next = (pending.get(item) ?? balance(operations, warehouse, item)) + quantity;
    if (!Number.isSafeInteger(next) || next < 0) throw new Error("Insufficient stock in this warehouse.");
    pending.set(item, next);
    return { id: crypto.randomUUID(), at: Date.now(), item, warehouse, quantity, source };
  });
  operations.movements.push(...movements);
}

export function positiveStockLines(operations: Operations, lines: StockLine[]) {
  if (!lines.length || lines.length > 20) throw new Error("Add between 1 and 20 lines.");
  for (const line of lines) {
    findRecord(operations.items, line.item, "item");
    if (!Number.isSafeInteger(line.quantity) || line.quantity < 1 || line.quantity > 1_000_000) throw new Error("Use whole quantities between 1 and 1,000,000.");
  }
}

export function receivePurchase(operations: Operations, id: string) {
  const purchase = findRecord(operations.purchases, id, "purchase order");
  if (purchase.received) throw new Error("This purchase order was already received.");
  inventoryChange(operations, purchase.warehouse, purchase.lines, `PO ${purchase.reference}`);
  purchase.received = true;
}

export function completeWork(operations: Operations, id: string) {
  const work = findRecord(operations.work, id, "work order");
  if (work.completed) throw new Error("This work order was already completed.");
  inventoryChange(operations, work.warehouse, [
    ...work.inputs.map(({ item, quantity }) => ({ item, quantity: -quantity })),
    work.output,
  ], `Work order ${work.reference}`);
  work.completed = true;
}

export function dispatchOrder(operations: Operations, orderId: string, reference: string, warehouse: string, lines: StockLine[]) {
  if (operations.dispatched.includes(orderId)) throw new Error("This sales order was already dispatched.");
  positiveStockLines(operations, lines);
  inventoryChange(operations, warehouse, lines.map(({item, quantity}) => ({item, quantity: -quantity})), `Sale ${reference}`);
  operations.dispatched.push(orderId);
}

export function transferStock(operations: Operations, from: string, to: string, line: StockLine) {
  if (from === to) throw new Error("Select two different warehouses.");
  positiveStockLines(operations, [line]);
  const source = findRecord(operations.warehouses, from, "source warehouse");
  const destination = findRecord(operations.warehouses, to, "destination warehouse");
  const updated = { ...operations, movements: [...operations.movements] };
  inventoryChange(updated, from, [{ ...line, quantity: -line.quantity }], `Transfer to ${destination.name}`);
  inventoryChange(updated, to, [line], `Transfer from ${source.name}`);
  operations.movements = updated.movements;
}

function parseTry(input: string) {
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(input)) throw new Error("Enter TRY with up to two decimal places.");
  const [whole, fraction = ""] = input.split(".");
  const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  if (!minor) throw new Error("Enter a positive TRY amount.");
  return minor;
}

export function mockQuote(from: Quote["from"], input: string, rate: string): Quote {
  const tryPerUsdc = parseTry(rate);
  const amount = from === "TRY" ? parseTry(input) : parseUsdc(input);
  const output = from === "TRY" ? amount * 1_000_000n / tryPerUsdc : amount * tryPerUsdc / 1_000_000n;
  if (!output || (from === "TRY" && output >= 1n << 64n)) throw new Error("Conversion is outside the supported amount range.");
  return { id: crypto.randomUUID(), at: Date.now(), from, input: amount.toString(), output: output.toString(), rate: tryPerUsdc.toString() };
}

export function mockBalance(quotes: Quote[]) {
  return quotes.reduce((balance, quote) => balance + (quote.from === "TRY" ? BigInt(quote.output) : -BigInt(quote.input)), 0n);
}

export function recordMockConversion(operations: Operations, quote: Quote) {
  if (quote.from === "USDC" && BigInt(quote.input) > mockBalance(operations.quotes)) {
    throw new Error("Cash out is limited to the simulated USDC balance.");
  }
  operations.quotes.push(quote);
}

export function moneyText(value: string, decimals: number) {
  const scale = 10n ** BigInt(decimals);
  const amount = BigInt(value);
  return `${(amount / scale).toLocaleString("en-US")}.${(amount % scale).toString().padStart(decimals, "0")}`;
}
