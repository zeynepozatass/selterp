import type { Metadata } from "next";
import { ThemeProvider } from "@/components/theme-provider";
import { ToastProvider } from "@/components/ui/toast";
import { WalletProviders } from "@/components/wallet-providers";
import "@solana/wallet-adapter-react-ui/styles.css";
import "./globals.css";
import "./foundation.css";
import "./selterp.css";

export const metadata: Metadata = {
  title: "Selterp | Order-to-payment workspace",
  description: "Manage invoices and settle payments through USDC escrow on Solana devnet.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body><ThemeProvider><ToastProvider><WalletProviders>{children}</WalletProviders></ToastProvider></ThemeProvider></body>
    </html>
  );
}
