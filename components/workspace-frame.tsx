"use client";

import { useId, useState, type ReactNode } from "react";
import Link from "next/link";
import { Building2, ClipboardList, FileText, LayoutDashboard, LockKeyhole, LogOut, Menu, Settings, X } from "lucide-react";
import { useWallet } from "@solana/wallet-adapter-react";
import { useToast } from "@/components/ui/toast";
import { SiteBrand } from "@/components/site-brand";
import { ThemeToggle } from "@/components/theme-toggle";
import { WorkspaceExample } from "@/components/workspace-example";

const destinations = [
  { label: "Overview", href: "/dashboard/", icon: LayoutDashboard },
  { label: "Invoices", href: "/dashboard/?view=invoices", icon: FileText },
  { label: "Escrow", href: "/dashboard/?view=escrow", icon: LockKeyhole },
  { label: "Sales orders", href: "/dashboard/orders/", icon: ClipboardList },
  { label: "Business", href: "/dashboard/business/", icon: Building2 },
] as const;
export type WorkspaceSection = typeof destinations[number]["label"];
export type SettlementSection = Extract<WorkspaceSection, "Overview" | "Invoices" | "Escrow">;

export function WorkspaceFrame({ section, location, onNavigate, children, exampleContext }: {
  section: WorkspaceSection;
  location?: string;
  onNavigate?: (section: SettlementSection) => void;
  children: ReactNode;
  exampleContext?: string;
}) {
  const [menu, setMenu] = useState(false);
  const { disconnect } = useWallet();
  const toast = useToast();
  const nav = useId();

  return <div className="landing shell ops-shell">
    <header className="ops-topbar">
      <div className="ops-topbar-start">
        <button type="button" className="ops-menu-toggle" aria-controls={nav} aria-expanded={menu}
          aria-label={menu ? "Close workspace menu" : "Open workspace menu"}
          onClick={() => setMenu(!menu)}>{menu ? <X size={22} /> : <Menu size={22} />}</button>
        <SiteBrand className="site-brand ops-mobile-brand" />
        <span className="ops-location">Workspace <span aria-hidden="true">/</span> <strong>{location ?? section}</strong></span>
      </div>
      <div className="ops-account"><span className="ops-network">Solana Devnet</span><ThemeToggle />
        <details className="wallet-settings">
          <summary aria-label="Wallet settings"><Settings size={18} aria-hidden="true" /></summary>
          <div className="wallet-settings-menu"><button type="button" onClick={() => {
            void disconnect().catch(() => toast({ tone: "error", message: "Could not disconnect the wallet. Please try again." }));
          }}><LogOut size={16} aria-hidden="true" /> Disconnect wallet</button></div>
        </details>
      </div>
    </header>
    <aside className={menu ? "ops-side ops-side-open" : "ops-side"}>
      <SiteBrand className="site-brand ops-desktop-brand" />
      <nav id={nav} className="ops-navigation" aria-label="Workspace">
        {destinations.map(({ label, href, icon: Icon }) => {
          const current = section === label ? "page" : undefined;
          const content = <><Icon size={18} aria-hidden="true" />{label}</>;
          return onNavigate && (label === "Overview" || label === "Invoices" || label === "Escrow")
            ? <button type="button" aria-current={current} key={label} onClick={() => { onNavigate(label); setMenu(false); }}>{content}</button>
            : <Link href={href} aria-current={current} key={label} onClick={() => setMenu(false)}>{content}</Link>;
        })}
      </nav>
    </aside>
    <main className="workspace ops-main">{children}<WorkspaceExample section={section} context={exampleContext} /></main>
  </div>;
}
