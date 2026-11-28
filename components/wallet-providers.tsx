"use client";

import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import { PhantomWalletAdapter } from "@solana/wallet-adapter-phantom";
import { SolflareWalletAdapter } from "@solana/wallet-adapter-solflare";
import { WalletAdapterNetwork, isWalletAdapterCompatibleStandardWallet } from "@solana/wallet-adapter-base";
import { getWallets } from "@wallet-standard/app";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { ConnectionConfig } from "@solana/web3.js";
import { useToast } from "@/components/ui/toast";
import { RPC_URL } from "@/lib/solana";

const rpcConfig: ConnectionConfig = {
  commitment: "confirmed",
  fetch: (url, options) => fetch(url, { ...options, signal: options?.signal ?? AbortSignal.timeout(15_000) }),
};

export function WalletProviders({ children }: { children: ReactNode }) {
  const notify = useToast();
  const fallbacks = useMemo(() => [
    new PhantomWalletAdapter(),
    new SolflareWalletAdapter({ network: WalletAdapterNetwork.Devnet }),
  ], []);
  const [wallets, setWallets] = useState<typeof fallbacks>([]);
  useEffect(() => {
    const registry = getWallets();
    function update() {
      const detected = new Set(registry.get().filter(isWalletAdapterCompatibleStandardWallet).map(({ name }) => name));
      setWallets(fallbacks.filter(({ name }) => !detected.has(name)));
    }
    update();
    const stopRegister = registry.on("register", update);
    const stopUnregister = registry.on("unregister", update);
    return () => { stopRegister(); stopUnregister(); };
  }, [fallbacks]);
  const onError = useCallback((error: Error) => {
    // Signing failures are already shown beside the form or action that requested the signature.
    if (error.name === "WalletSignTransactionError") return;
    const message = /rejected|declined|denied/i.test(error.message) ? "The wallet request was declined. Try again when ready."
      : "The wallet could not connect. Unlock Phantom or Solflare and try again.";
    notify({ tone: "error", message });
  }, [notify]);

  return (
    <ConnectionProvider endpoint={RPC_URL} config={rpcConfig}>
      <WalletProvider wallets={wallets} autoConnect onError={onError}>
        <WalletModalProvider>{children}</WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
