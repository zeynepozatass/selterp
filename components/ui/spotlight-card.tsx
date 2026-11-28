"use client";

import { useRef, type PointerEvent, type ReactNode } from "react";

const cardSelector = [
  ".page-banner",
  ".workspace-entry-access",
  ".ops-next",
  ".ops-balances",
  ".invoice-section",
  ".invoice-page-card",
  ".invoice-created",
  ".ops-business-metrics",
  ".invoice-record-content .invoice-detail > :is(.detail-summary, section)",
].join(", ");

export function GlowCard({ children }: { children: ReactNode }) {
  const active = useRef<HTMLElement | null>(null);

  function clear() {
    active.current?.removeAttribute("data-spotlight-active");
    active.current = null;
  }

  function highlight(event: PointerEvent<HTMLDivElement>) {
    const card = event.pointerType !== "touch" && event.target instanceof Element
      ? event.target.closest<HTMLElement>(cardSelector) : null;
    if (!card || !event.currentTarget.contains(card)) {
      clear();
      return;
    }

    if (active.current !== card) {
      clear();
      active.current = card;
      card.setAttribute("data-spotlight-active", "");
    }

    const { left, top } = card.getBoundingClientRect();
    card.style.setProperty("--spotlight-x", `${event.clientX - left}px`);
    card.style.setProperty("--spotlight-y", `${event.clientY - top}px`);
  }

  return (
    <div data-workspace-spotlight onPointerMove={highlight} onPointerLeave={clear} onPointerCancel={clear}>
      {children}
    </div>
  );
}
