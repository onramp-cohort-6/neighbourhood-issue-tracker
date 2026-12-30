"use client";

import { Icon } from "@/components/ui/icon";
import { useI18n } from "@/i18n/provider";
import type { Role } from "@/lib/session";
import { bottomNavigationFor, type View } from "./views";

type Props = { role: Role; view: View; onNavigate: (view: View) => void; onReport: () => void };

/** Phones only: the main places within reach of a thumb. */
export function BottomNav({ role, view, onNavigate, onReport }: Props) {
  const { t } = useI18n();
  const items = bottomNavigationFor(role);
  const link = (item: (typeof items)[number]) => (
    <button key={item.view} type="button" className={view === item.view ? "active" : ""} aria-current={view === item.view ? "page" : undefined} onClick={() => onNavigate(item.view)}>
      <Icon name={item.icon} size={21}/><span>{t(`bottomNav.${item.view}`)}</span>
    </button>
  );
  if (role !== "resident") return <nav className="bottom-nav" aria-label={t("sidebar.mainNavigation")}>{items.map(link)}</nav>;
  return (
    <nav className="bottom-nav" aria-label={t("sidebar.mainNavigation")}>
      {items.slice(0, 2).map(link)}
      <button type="button" className="bottom-report" onClick={onReport}><span><Icon name="plus" size={22}/></span><span>{t("bottomNav.report")}</span></button>
      {items.slice(2).map(link)}
    </nav>
  );
}
