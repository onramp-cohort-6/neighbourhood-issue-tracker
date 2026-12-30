"use client";

/* eslint-disable @next/next/no-img-element -- The logo is a signed link from the API, already small. */
import { useState } from "react";
import { useT } from "@/i18n/provider";
import { mediaUrl } from "@/lib/api/client";

/** The default mark: two leaves, in the brand colour. */
function Leaves({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true">
      <path d="M20 37C7 34 3 22 6 9c11 1 18 8 14 28Z" fill="var(--primary)"/>
      <path d="M21 37c12-2 17-12 15-23-9 0-16 6-15 23Z" fill="color-mix(in srgb, var(--primary) 62%, var(--card))"/>
      <path d="M20 36c-1-9-4-15-9-20m10 20c1-7 4-12 9-16" stroke="var(--card)" strokeWidth="1.6" strokeLinecap="round"/>
    </svg>
  );
}

/** The municipality's (or the platform's) logo, or the default mark when there is none or it cannot load. */
export function BrandMark({ logoUrl, size = 38 }: { logoUrl?: string | null; size?: number }) {
  const t = useT();
  const [failed, setFailed] = useState<string | null>(null);
  if (!logoUrl || failed === logoUrl) return <span className="brand-mark"><Leaves size={size}/></span>;
  return <span className="brand-mark"><img src={mediaUrl(logoUrl)} width={size} height={size} alt={t("brand.logoAlt")} onError={() => setFailed(logoUrl)}/></span>;
}

export function Brand({ logoUrl, onClick }: { logoUrl?: string | null; onClick?: () => void }) {
  const t = useT();
  const text = <span className="brand-text"><strong>{t("brand.name")}</strong><small>{t("brand.tagline")}</small></span>;
  if (!onClick) return <span className="brand"><BrandMark logoUrl={logoUrl}/>{text}</span>;
  return <button type="button" className="brand" onClick={onClick}><BrandMark logoUrl={logoUrl}/>{text}</button>;
}
