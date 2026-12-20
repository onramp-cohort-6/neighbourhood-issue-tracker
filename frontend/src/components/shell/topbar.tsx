"use client";

import { Icon } from "@/components/ui/icon";
import { LanguageSwitcher } from "@/components/ui/language-switcher";
import { useI18n } from "@/i18n/provider";
import type { Municipality } from "@/lib/issues";
import { isStaff, type Role } from "@/lib/session";
import type { View } from "./views";

type Props = { role: Role; city: Municipality; view: View; onOpenMenu: () => void; onOpenUpdates: () => void };

export function Topbar({ role, city, view, onOpenMenu, onOpenUpdates }: Props) {
  const { t } = useI18n();
  const master = role === "master";
  const staff = isStaff(role);
  const cityName = t(`municipality.${city}`);
  const trail = t(master ? "topbar.oversight" : staff ? "topbar.staffRoot" : "topbar.residentRoot", { city: cityName });
  const current = master && view === "municipal" ? t("topbar.inspection", { city: cityName }) : t(`nav.${view}`);

  return (
    <header className="topbar">
      <div className="breadcrumb">
        <button className="icon-button mobile-menu" onClick={onOpenMenu} aria-label={t("topbar.openNavigation")}><Icon name="menu"/></button>
        <span>{trail}</span><span className="breadcrumb-slash">/</span><strong>{current}</strong>
      </div>
      <div className="topbar-right">
        <span className="demo-label">{t("topbar.preview")}</span>
        {!staff && <button className="icon-button notification-button" onClick={onOpenUpdates} aria-label={t("topbar.openUpdates")}><Icon name="bell"/><i/></button>}
        <span className="topbar-divider"/>
        <span className="country-flag" role="img" aria-label={t("topbar.lebanon")}>🇱🇧</span>
        <LanguageSwitcher/>
      </div>
    </header>
  );
}
