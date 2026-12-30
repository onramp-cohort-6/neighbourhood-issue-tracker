"use client";

import { usePathname, useRouter } from "next/navigation";
import { localeNames, locales, switchLocalePath, type Locale } from "@/i18n/config";
import { saveLocale } from "@/i18n/cookie";
import { useI18n } from "@/i18n/provider";

/** Short labels for the buttons. Each is written in its own language. */
const labels: Record<Locale, string> = { en: "EN", ar: "العربية", fr: "FR" };

/** Buttons on wide screens, a small list on phones (the stylesheet shows one of the two). */
export function LanguageSwitcher() {
  const { locale, t } = useI18n();
  const pathname = usePathname();
  const router = useRouter();

  function choose(next: Locale) {
    if (next === locale) return;
    saveLocale(next);
    // The query stays: an invitation link carries its token there.
    router.replace(switchLocalePath(pathname, next) + window.location.search);
  }

  return (
    <>
      <div className="language-switcher" role="group" aria-label={t("common.language")}>
        {locales.map(code => (
          <button key={code} type="button" lang={code} title={localeNames[code]} aria-current={code === locale} onClick={() => choose(code)}>{labels[code]}</button>
        ))}
      </div>
      <select className="language-select" aria-label={t("common.language")} value={locale} onChange={event => choose(event.target.value as Locale)}>
        {locales.map(code => <option key={code} value={code} lang={code}>{labels[code]}</option>)}
      </select>
    </>
  );
}
