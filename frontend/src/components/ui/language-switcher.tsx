"use client";

import { usePathname, useRouter } from "next/navigation";
import { localeNames, locales, switchLocalePath, type Locale } from "@/i18n/config";
import { saveLocale } from "@/i18n/cookie";
import { useI18n } from "@/i18n/provider";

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
    <div className="language-switcher" role="group" aria-label={t("common.language")}>
      {locales.map(code => (
        <button key={code} lang={code} aria-current={code === locale} onClick={() => choose(code)}>{localeNames[code]}</button>
      ))}
    </div>
  );
}
