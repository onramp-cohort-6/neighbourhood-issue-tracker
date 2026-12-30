"use client";

import { Icon } from "@/components/ui/icon";
import { useI18n } from "@/i18n/provider";

export type ResidentView = "overview" | "explore" | "map" | "mine" | "supported";

/** The title of a resident page. The overview has its welcome banner instead. */
export function PageHeading({ view, onReport }: { view: Exclude<ResidentView, "overview">; onReport: () => void }) {
  const { t } = useI18n();
  return (
    <section className="page-heading">
      <div>
        <h1>{t(`heading.${view}.title`)}</h1>
        <p>{t(`heading.${view}.text`)}</p>
      </div>
      <button type="button" className="button primary report-button" onClick={onReport}>{t("heading.report")} <Icon name="plus" size={18}/></button>
    </section>
  );
}
