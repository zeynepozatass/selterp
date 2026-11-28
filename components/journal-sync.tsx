"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import type { PublicKey } from "@solana/web3.js";
import { syncJournal, readJournal, journalChanged, type JournalEntry } from "@/lib/journal";
import { useInvoiceProgram } from "@/lib/use-invoice-program";
import { readableTransactionError } from "@/lib/escrow";

export function useJournal(wallet: PublicKey | null) {
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  useEffect(() => {
    if (!wallet) return;
    function read() {
      try { setEntries(readJournal(wallet!)); }
      catch { setEntries([]); }
    }
    read();
    window.addEventListener(journalChanged, read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener(journalChanged, read);
      window.removeEventListener("storage", read);
    };
  }, [wallet]);
  return entries;
}

export function JournalSync({ children }: { children: ReactNode }) {
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  const { program } = useInvoiceProgram();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!publicKey || !program) return;
    const wallet = publicKey;
    const target = program;
    let active = true;
    let running = false;
    async function refresh() {
      if (running || document.visibilityState !== "visible") return;
      running = true;
      try {
        await syncJournal(connection, target, wallet);
        if (active) setError("");
      } catch (cause) {
        if (active) setError(readableTransactionError(cause));
      } finally { running = false; }
    }
    void refresh();
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("selterp:refresh-journal", refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("selterp:refresh-journal", refresh);
    };
  }, [connection, program, publicKey]);
  return <>{error && <p className="journal-sync-error" role="status">Settlement journal sync · {error}</p>}{children}</>;
}
