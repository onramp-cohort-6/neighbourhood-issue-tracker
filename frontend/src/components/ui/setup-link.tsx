"use client";

import { useState } from "react";
import { useI18n } from "@/i18n/provider";
import type { SetupLink } from "@/lib/api/types";

/**
 * The link a new colleague opens to choose a password. It is also emailed, but whoever sent
 * the invitation can always pass it on themselves, so a lost email blocks nobody.
 */
export function SetupLinkNotice({ link }: { link: SetupLink }) {
  const { t, href, formatDateTime } = useI18n();
  const [copied, setCopied] = useState(false);
  const url = `${window.location.origin}${href("/setup-password")}?token=${encodeURIComponent(link.setupToken)}`;

  async function copy() {
    try { await navigator.clipboard.writeText(url); setCopied(true); } catch { /* The field below can be copied by hand. */ }
  }

  return (
    <div className="notice setup-link" role="status">
      <div>
        <strong>{t(`setupLink.${link.purpose}`)}</strong>
        <p>{t("setupLink.text", { date: formatDateTime(link.expiresAt) })}</p>
        <input readOnly dir="ltr" value={url} aria-label={t("setupLink.label")} onFocus={event => event.target.select()}/>
        <button type="button" className="button secondary" onClick={copy}>{t(copied ? "setupLink.copied" : "setupLink.copy")}</button>
      </div>
    </div>
  );
}
