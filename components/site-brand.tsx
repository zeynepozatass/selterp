import Link from "next/link";

export function SiteBrand({ className = "site-brand" }: { className?: string }) {
  return <Link className={className} href="/" aria-label="Selterp home">
    <span className="selterp-monogram" aria-hidden="true"><svg viewBox="0 0 64 64" fill="none">
      <circle cx="32" cy="32" r="29" stroke="currentColor" strokeWidth=".75" opacity=".75" />
      <text x="14" y="40" fontFamily="Georgia, serif" fontSize="37" fontWeight="400" fill="currentColor">S</text>
      <text x="29" y="48" fontFamily="Georgia, serif" fontSize="33" fontWeight="400" fill="currentColor">T</text>
      <path d="M38 22h11M15 47h8" stroke="currentColor" strokeWidth=".7" opacity=".75" />
    </svg></span>
    <span className="selterp-wordmark">selterp</span>
  </Link>;
}
