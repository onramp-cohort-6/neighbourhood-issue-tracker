"use client";

import { Icon } from "@/components/ui/icon";
import { useI18n } from "@/i18n/provider";
import type { Municipality } from "@/lib/issues";

export type ResidentView = "overview" | "explore" | "map" | "mine" | "supported";

export function PageHeading({ view, city, onReport }: { view: ResidentView; city: Municipality; onReport: () => void }) {
  const { t, locale } = useI18n();
  const cityName = t(`municipality.${city}`);
  return (
    <section className="page-heading">
      <div>
        <div className="eyebrow green-text"><span className="live-dot"/>{t("heading.location", { city: cityName.toLocaleUpperCase(locale) })}</div>
        <h1>{t(`heading.${view}.title`)}</h1>
        <p>{t(`heading.${view}.text`)}</p>
      </div>
      <button className="button primary report-button" onClick={onReport}><Icon name="plus" size={19}/>{t("heading.report")}</button>
    </section>
  );
}
