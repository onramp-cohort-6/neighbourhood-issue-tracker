"use client";

import { Icon } from "@/components/ui/icon";
import { LanguageSwitcher } from "@/components/ui/language-switcher";
import { useI18n } from "@/i18n/provider";
import type { Role } from "@/lib/session";
import type { View } from "./views";

type Props = { role: Role; cityName: string; view: View; onOpenMenu: () => void };

export function Topbar({ role, cityName, view, onOpenMenu }: Props) {
  const { t } = useI18n();
  const master = role === "master_admin";
  const staff = role !== "resident";
  const trail = t(master ? "topbar.oversight" : staff ? "topbar.staffRoot" : "topbar.residentRoot", { city: cityName });
  const current = master && view === "municipal" ? t("topbar.inspection", { city: cityName }) : t(`nav.${view}`);

  return (
    <header className="topbar">
      <div className="breadcrumb">
        <button className="icon-button mobile-menu" onClick={onOpenMenu} aria-label={t("topbar.openNavigation")}><Icon name="menu"/></button>
        <span>{trail}</span><span className="breadcrumb-slash">/</span><strong>{current}</strong>
      </div>
      <div className="topbar-right">
        <span className="country-flag" role="img" aria-label={t("topbar.lebanon")}>🇱🇧</span>
        <LanguageSwitcher/>
      </div>
    </header>
  );
}
