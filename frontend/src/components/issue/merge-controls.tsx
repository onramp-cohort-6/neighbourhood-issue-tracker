"use client";

import { useState } from "react";
import { useI18n } from "@/i18n/provider";
import { localizedText, type Issue } from "@/lib/issues";

export function MergeControls({ candidates, onMerge }: { candidates: Issue[]; onMerge: (targetId: string) => void }) {
  const { t, locale } = useI18n();
  const [target, setTarget] = useState("");
  const [confirmed, setConfirmed] = useState(false);

  return (
    <div className="merge-controls">
      <h3>{t("merge.title")}</h3>
      <p className="small muted">{t("merge.text")}</p>
      <label>{t("merge.keep")}
        <select value={target} onChange={event => { setTarget(event.target.value); setConfirmed(false); }}>
          <option value="">{t("merge.select")}</option>
          {candidates.map(item => <option key={item.id} value={item.id}>{item.id} · {localizedText(item, locale).title}</option>)}
        </select>
      </label>
      <label className="checkbox-row"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)}/>{t("merge.confirm")}</label>
      <button className="button secondary" disabled={!target || !confirmed} onClick={() => onMerge(target)}>{t("merge.action")}</button>
    </div>
  );
}
