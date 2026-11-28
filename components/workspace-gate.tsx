"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";
import { WalletReadyState } from "@solana/wallet-adapter-base";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { ArrowRight, ExternalLink, ShieldAlert } from "lucide-react";
import { SiteBrand } from "@/components/site-brand";
import { PageBanner } from "@/components/page-banner";
import { ThemeToggle } from "@/components/theme-toggle";
import { WalletConnectButton } from "@/components/wallet-connect-button";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/loading-state";
import { assertDevnet, DevnetMismatchError } from "@/lib/solana";

const providers = [
  { name: "Phantom", site: "https://phantom.com/download" },
  { name: "Solflare", site: "https://www.solflare.com/download/" },
] as const;

export function WorkspaceGate({ children }: { children: ReactNode }) {
  const { connection } = useConnection();
  const { connect, connected, connecting, publicKey, select, wallet, wallets } = useWallet();
  const [mounted, setMounted] = useState(false);
  const owner = mounted && connected ? publicKey?.toBase58() : undefined;
  const [attempt, setAttempt] = useState(0);
  const [verification, setVerification] = useState<{
    owner: string;
    connection: typeof connection;
    attempt: number;
    error?: string;
  } | null>(null);

  useEffect(() => { setMounted(true); }, []);

  useEffect(() => {
    if (!owner) {
      setVerification(null);
      return;
    }

    let active = true;
    void assertDevnet(connection).then(() => {
      if (active) setVerification({ owner, connection, attempt });
    }).catch((error: unknown) => {
      if (active) setVerification({
        owner, connection, attempt,
        error: error instanceof DevnetMismatchError ? error.message : "The Solana Devnet RPC is unavailable. Try again.",
      });
    });
    return () => { active = false; };
  }, [owner, connection, attempt]);

  const current = verification?.owner === owner && verification?.connection === connection && verification.attempt === attempt
    ? verification : null;
  if (owner && current && !current.error) return <Fragment key={owner}>{children}</Fragment>;

  return (
    <div className="landing gate">
      <header className="site-header">
        <div className="site-container site-nav"><SiteBrand /><ThemeToggle /></div>
      </header>
      <main className="workspace-entry site-container">
        <PageBanner className="workspace-entry-intro" artwork="concrete"
          title={owner ? (current?.error ? "Check your network" : "Opening workspace") : "Open your workspace"}
          eyebrow={<p className="chain-label"><span aria-hidden="true" /> Solana Devnet</p>} />
        <div className="workspace-entry-access">
          {owner ? <>
            {current?.error
              ? <><p className="workspace-entry-error" role="alert"><ShieldAlert size={19} aria-hidden="true" />{current.error}</p><div className="gate-actions"><Button onClick={() => setAttempt((value) => value + 1)}>Retry Devnet</Button><WalletConnectButton /></div></>
              : <LoadingState label="Verifying Solana Devnet…" />}
          </> : <>
            <h2>Choose a wallet</h2>
            <ul className="workspace-wallets">
              {providers.map(({ name, site }) => {
                const option = wallets.find(({ adapter }) => adapter.name === name);
                const ready = option?.readyState === WalletReadyState.Installed || option?.readyState === WalletReadyState.Loadable;
                const identity = <span className="workspace-wallet-name">
                  <span className="workspace-wallet-icon">{mounted && option && <img src={option.adapter.icon} alt="" width={22} height={22} />}</span>{name}
                </span>;
                return <li key={name}>{mounted && !ready
                  ? <a href={site} target="_blank" rel="noreferrer" aria-label={`Get ${name} (opens in a new tab)`}>
                    {identity}<span className="workspace-wallet-action">Get wallet <ExternalLink size={16} aria-hidden="true" /></span>
                  </a>
                  : <button type="button" disabled={!mounted || connecting} aria-label={`Connect ${name}`} onClick={() => {
                    if (!option) return;
                    if (wallet?.adapter.name === option.adapter.name) void connect().catch(() => {});
                    else select(option.adapter.name);
                  }}>
                    {identity}<span className="workspace-wallet-action">Connect <ArrowRight size={17} aria-hidden="true" /></span>
                  </button>}</li>;
              })}
            </ul>
            {mounted && connecting && <LoadingState label="Waiting for wallet approval…" />}
            <p>Use the wallet assigned to your invoice to view its status and available actions.</p>
          </>}
        </div>
      </main>
    </div>
  );
}
