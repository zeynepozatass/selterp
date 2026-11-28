import { PublicKey } from "@solana/web3.js";
import { orderAmount, type Order } from "./orders";

const MAX_BACKUP_BYTES = 5 * 1024 * 1024;
type Backup = { format: "selterp-workspace"; version: 1; wallet: string; exportedAt: string; records: Record<string, string> };

function kind(key: string, wallet: string): "erp" | "order" | "invoice" | null {
  if (key === `selterp:erp:v1:${wallet}`) return "erp";
  if (key.startsWith(`selterp:orders:v1:${wallet}:`) && /^[a-f0-9]{64}$/.test(key.split(":").at(-1) ?? "")) return "order";
  const parts = key.split(":");
  if (parts.length === 5 && parts[0] === "centerp" && parts[1] === "devnet" && parts[3] === wallet) {
    try { new PublicKey(parts[2]); new PublicKey(parts[4]); return "invoice"; } catch { return null; }
  }
  return null;
}

function validateRecord(key: string, raw: string, wallet: string) {
  const category = kind(key, wallet);
  if (!category || typeof raw !== "string" || raw.length > MAX_BACKUP_BYTES) throw new Error("Backup contains an invalid record.");
  let value: any;
  try { value = JSON.parse(raw); } catch { throw new Error("Backup contains invalid JSON data."); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Backup contains an invalid record.");
  if (category === "erp") {
    const lists = ["contacts", "items", "warehouses", "purchases", "work", "employees", "payroll", "movements", "quotes", "dispatched"];
    if (!Array.isArray(value.companies) || !value.records || typeof value.active !== "string" ||
      !value.companies.some((c: any) => c?.id === value.active) ||
      !value.companies.every((c: any) => c && typeof c.id === "string" && typeof c.name === "string" &&
        lists.every((field) => Array.isArray(value.records[c.id]?.[field])))) throw new Error("Backup contains an invalid workspace.");
  } else if (category === "order") {
    if (value.id !== key.split(":").at(-1) || !/^[a-f0-9]{64}$/.test(value.salt) ||
      ![value.reference, value.customer, value.description, value.buyer, value.resolver].every((v) => typeof v === "string") ||
      ![value.created, value.deliveryDays, value.reviewDays].every(Number.isSafeInteger) || !Array.isArray(value.lines)) {
      throw new Error("Backup contains an invalid order.");
    }
    orderAmount((value as Order).lines);
  } else if (![value.reference, value.customer, value.description, value.salt].every((v) => typeof v === "string")) {
    throw new Error("Backup contains invalid private invoice details.");
  }
}

export function makeWorkspaceBackup(storage: Storage, wallet: string): Backup {
  const records: Record<string, string> = Object.create(null);
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key || !kind(key, wallet)) continue;
    const value = storage.getItem(key);
    if (value !== null) { validateRecord(key, value, wallet); records[key] = value; }
  }
  const backup: Backup = { format: "selterp-workspace", version: 1, wallet, exportedAt: new Date().toISOString(), records };
  if (new TextEncoder().encode(JSON.stringify(backup, null, 2)).length > MAX_BACKUP_BYTES) {
    throw new Error("Workspace exceeds the 5 MB backup limit.");
  }
  return backup;
}

export function restoreWorkspaceBackup(storage: Storage, wallet: string, text: string) {
  if (new TextEncoder().encode(text).length > MAX_BACKUP_BYTES) throw new Error("Backup exceeds the 5 MB limit.");
  let backup: Backup;
  try { backup = JSON.parse(text); } catch { throw new Error("The selected file is not valid JSON."); }
  if (!backup || backup.format !== "selterp-workspace" || backup.version !== 1 || backup.wallet !== wallet ||
    !backup.records || typeof backup.records !== "object" || Array.isArray(backup.records)) {
    throw new Error("This backup is invalid or belongs to a different wallet.");
  }
  const records = Object.entries(backup.records);
  if (records.length > 10_000) throw new Error("Backup contains too many records.");
  for (const [key, raw] of records) validateRecord(key, raw, wallet);
  const additions = records.filter(([key]) => storage.getItem(key) === null);
  const added: string[] = [];
  try { for (const [key, raw] of additions) { storage.setItem(key, raw); added.push(key); } }
  catch { for (const key of added) storage.removeItem(key); throw new Error("Restore failed; new records were rolled back. Check available browser storage."); }
  return { restored: additions.length, skipped: records.length - additions.length };
}
