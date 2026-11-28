"use client";

import { BaseWalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { useWallet } from "@solana/wallet-adapter-react";
import { useEffect, useState } from "react";

const labels = {
  "no-wallet": "Connect wallet",
  "has-wallet": "Connect wallet",
  connecting: "Connecting…",
  "change-wallet": "Change wallet",
  "copy-address": "Copy address",
  copied: "Copied",
  disconnect: "Disconnect",
};

export function WalletConnectButton() {
  const { publicKey } = useWallet();
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  if (!mounted) return <button type="button" className="wallet-adapter-button selterp-wallet" disabled>Connect wallet</button>;
  return <BaseWalletMultiButton className="selterp-wallet" labels={labels}>
    {publicKey ? `${publicKey.toBase58().slice(0, 4)}…` : undefined}
  </BaseWalletMultiButton>;
}
