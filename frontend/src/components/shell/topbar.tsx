"use client";

import { Brand } from "@/components/theme/brand-mark";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { Icon } from "@/components/ui/icon";
import { LanguageSwitcher } from "@/components/ui/language-switcher";
import { useI18n } from "@/i18n/provider";
import type { Role } from "@/lib/session";
import type { View } from "./views";

type Props = { role: Role; cityName: string; logoUrl: string | null; view: View; onOpenMenu: () => void };

export function Topbar({ role, cityName, logoUrl, view, onOpenMenu }: Props) {
  const { t } = useI18n();
  const current = role === "master_admin" && view === "municipal" ? t("topbar.inspection", { city: cityName }) : t(`nav.${view}`);

  return (
    <header className="topbar">
      <div className="topbar-brand"><Brand logoUrl={logoUrl}/></div>
      <div className="breadcrumb" aria-label={t("topbar.youAreHere")}>
        <Icon name="home" size={17}/><span className="breadcrumb-slash">/</span><strong>{current}</strong>
      </div>
      <div className="topbar-right">
        <LanguageSwitcher/>
        <ThemeToggle/>
        <button type="button" className="icon-button mobile-menu" onClick={onOpenMenu} aria-label={t("topbar.openNavigation")}><Icon name="menu"/></button>
      </div>
    </header>
  );
}
