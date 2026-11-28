import Link from "next/link";
import { ArrowRight, CircleDollarSign, FileCheck2, FileText } from "lucide-react";
import { SiteBrand } from "@/components/site-brand";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { ImageStreamHero } from "@/components/ui/image-stream-hero";

const streamImages = [
  { src: "/stream/blue-facade.webp" }, { src: "/stream/amber-facade.webp" },
  { src: "/stream/concrete-grid.webp" }, { src: "/stream/lit-windows.webp" },
  { src: "/stream/violet-courtyard.webp" },
];

export default function Home() {
  return <div className="landing selterp-home">
    <header className="site-header">
      <div className="site-container site-nav">
        <SiteBrand />
        <nav aria-label="Product"><a href="#how-it-works">How it works</a></nav>
        <div className="site-nav-actions"><ThemeToggle />
          <Button asChild variant="outline" className="site-nav-button"><Link href="/dashboard/">Workspace <ArrowRight size={15} aria-hidden="true" /></Link></Button>
        </div>
      </div>
    </header>
    <main className="site-main">
      <section className="selterp-hero" aria-labelledby="homepage-title">
        <ImageStreamHero images={streamImages} axis={51} speed={24} showMotionToggle className="selterp-image-stream">
          <div className="selterp-hero-copy">
            <h1 id="homepage-title">Protect the payment.<br /><em>Keep the proof.</em></h1>
            <div className="selterp-hero-action">
              <p>Turn sales orders into USDC invoices, hold funds in escrow, and trace every release or refund back to the order.</p>
            </div>
          </div>
        </ImageStreamHero>
      </section>
      <section className="site-container selterp-guide" id="how-it-works">
        <h2>From invoice to verified settlement</h2>
        <dl>
          <div><dt><FileText size={20} aria-hidden="true" /> Issue from a sales order</dt><dd>Carry the buyer, line items, and terms into the invoice. Commercial details stay in the merchant’s browser.</dd></div>
          <div><dt><CircleDollarSign size={20} aria-hidden="true" /> Settle after delivery</dt><dd>The buyer funds escrow and reviews the delivery. A dispute lets the named resolver release or refund the payment.</dd></div>
          <div><dt><FileCheck2 size={20} aria-hidden="true" /> Verify against the order</dt><dd>Find the confirmed transaction and exact USDC transfer in the settlement journal.</dd></div>
        </dl>
      </section>
    </main>
    <footer className="site-footer"><div className="site-container"><SiteBrand /><span>USDC escrow on Solana Devnet</span></div></footer>
  </div>;
}
