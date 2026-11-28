"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, RotateCcw } from "lucide-react";
import { SiteBrand } from "@/components/site-brand";
import { PageBanner } from "@/components/page-banner";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";

const transitions = {
  Draft: [{ next: "Open", label: "Issue sample invoice", actor: "Merchant" }],
  Open: [{ next: "Funded", label: "Fund sample escrow", actor: "Buyer" }],
  Funded: [{ next: "Delivered", label: "Mark delivered", actor: "Merchant" }, { next: "Refunded", label: "Simulate missed-delivery refund", actor: "Timeout" }],
  Delivered: [{ next: "Released", label: "Approve & release", actor: "Buyer" }, { next: "Disputed", label: "Open dispute", actor: "Buyer" }],
  Disputed: [{ next: "Released", label: "Release to merchant", actor: "Resolver" }, { next: "Refunded", label: "Refund buyer", actor: "Resolver" }],
  Released: [],
  Refunded: [],
} as const;
type DemoState = keyof typeof transitions;
const descriptions: Record<DemoState, string> = {
  Draft: "The sales order has two line items. Issue an invoice using the recorded total.",
  Open: "The invoice is ready to fund. The delivery window starts once the buyer funds escrow.",
  Funded: "The invoice amount is locked in escrow. The merchant can mark delivery.",
  Delivered: "The review window is open. The buyer can approve release or open a dispute.",
  Disputed: "The named resolver can direct the locked payment to the merchant or return it to the buyer.",
  Released: "The merchant received 1,250.00 USDC in this simulation. The order and journal show the result.",
  Refunded: "The buyer received 1,250.00 USDC back in this simulation. The journal shows the refund.",
};

export function SettlementDemo() {
  const [timeline, setTimeline] = useState<DemoState[]>(["Draft"]);
  const state = timeline[timeline.length - 1];
  return <div className="landing selterp-demo">
    <header className="site-header"><div className="site-container site-nav">
      <SiteBrand /><div className="site-nav-actions"><ThemeToggle /><Button variant="outline" asChild><Link href="/dashboard/">Open workspace</Link></Button></div>
    </div></header>
    <main className="site-container demo-main">
      <PageBanner title="Follow a protected payment." artwork="amber"
        description="Try the merchant, buyer and resolver actions with sample USDC. This demo uses local sample data."
        eyebrow={<p className="chain-label"><span aria-hidden="true" /> Simulation</p>} />
      <div className="demo-columns">
        <section className="demo-card">
          <header><h2>Sales order</h2><strong>SO-1042</strong></header>
          <dl><div><dt>Brand audit × 2</dt><dd>750.00 USDC</dd></div><div><dt>Delivery package × 1</dt><dd>500.00 USDC</dd></div></dl>
          <div className="demo-order-total"><span>Order total</span><strong>1,250.00 USDC</strong></div>
          <div className="demo-state" role="status"><strong>{state}</strong><p>{descriptions[state]}</p></div>
          <div className="demo-controls">{transitions[state].map(({ next, label, actor }) => <Button key={label} onClick={() => setTimeline([...timeline, next])} variant={next === "Disputed" || next === "Refunded" ? "outline" : "primary"}>
            {label} <span>· {actor}</span><ArrowRight size={16} aria-hidden="true" />
          </Button>)}</div>
        </section>
        <section className="demo-card">
          <header><h2>Settlement timeline</h2><Button size="icon" variant="ghost" aria-label="Restart demo" onClick={() => setTimeline(["Draft"])}><RotateCcw size={17} /></Button></header>
          <ol className="demo-timeline">{timeline.map((step) => <li key={step} aria-current={step === state ? "step" : undefined}>{step}</li>)}</ol>
          <div className="demo-journal"><h3>Settlement journal</h3><p>{state === "Released" ? "Merchant payment · 1,250.00 USDC"
            : state === "Refunded" ? "Buyer refund · 1,250.00 USDC" : "A release or refund will appear here."}</p></div>
        </section>
      </div>
    </main>
  </div>;
}
