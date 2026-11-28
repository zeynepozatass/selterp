"use client";

import { AlertCircle, CheckCircle2, Info, LoaderCircle, X } from "lucide-react";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { TransactionLink } from "@/components/ui/transaction-link";

type Toast = { message: string; tone: "info" | "pending" | "success" | "error"; signature?: string };
const ToastContext = createContext<((toast: Toast) => void) | null>(null);
const icons = { info: Info, pending: LoaderCircle, success: CheckCircle2, error: AlertCircle };

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null);

  useEffect(() => {
    if (!toast || toast.tone === "pending" || toast.signature) return;
    const timeout = window.setTimeout(() => setToast(null), toast.tone === "error" ? 8000 : 5500);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  const Icon = toast && icons[toast.tone];
  return (
    <ToastContext.Provider value={setToast}>
      {children}
      {toast && Icon && <div className={`toast toast-${toast.tone}`} role={toast.tone === "error" ? "alert" : "status"}>
        <Icon size={19} className={toast.tone === "pending" ? "spin" : undefined} aria-hidden="true" />
        <div>{toast.message}{toast.signature && <TransactionLink signature={toast.signature} label="View transaction" />}</div>
        <button type="button" aria-label="Dismiss notification" onClick={() => setToast(null)}><X size={17} /></button>
      </div>}
    </ToastContext.Provider>
  );
}

export function useToast() {
  const notify = useContext(ToastContext);
  if (!notify) throw new Error("useToast requires ToastProvider");
  return notify;
}
