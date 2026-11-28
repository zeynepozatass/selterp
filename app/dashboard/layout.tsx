import type { Metadata } from "next";
import { WorkspaceGate } from "@/components/workspace-gate";
import { JournalSync } from "@/components/journal-sync";
import { GlowCard } from "@/components/ui/spotlight-card";
import "@/app/spotlight.css";

export const metadata: Metadata = {
  title: "Workspace | Selterp",
  robots: { index: false, follow: false },
};

export default function DashboardLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <GlowCard><WorkspaceGate><JournalSync>{children}</JournalSync></WorkspaceGate></GlowCard>;
}
