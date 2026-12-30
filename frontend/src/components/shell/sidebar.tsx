"use client";

import { HowItWorksArt } from "@/components/map/illustrations";
import { Brand } from "@/components/theme/brand-mark";
import { Icon } from "@/components/ui/icon";
import { useI18n } from "@/i18n/provider";
import { useMunicipalities } from "@/hooks/use-municipalities";
import { useMyReports } from "@/hooks/use-public-issues";
import type { Role } from "@/lib/session";
import { navigationFor, type View } from "./views";

type Props = {
  role: Role;
  /** Set for staff. Residents are anonymous. */
  person?: { displayName: string };
  municipalityId: string;
  logoUrl: string | null;
  view: View;
  open: boolean;
  onNavigate: (view: View) => void;
  onCityChange: (municipalityId: string) => void;
  onHelp: () => void;
  onSignOut: () => void;
};

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join("").toUpperCase();

export function Sidebar({ role, person, municipalityId, logoUrl, view, open, onNavigate, onCityChange, onHelp, onSignOut }: Props) {
  const { t, pick, formatNumber } = useI18n();
  const { items: municipalities, nameOf } = useMunicipalities();
  const reports = useMyReports();
  const myReportCount = reports.data?.pages.flatMap(page => page.items).length ?? 0;
  const master = role === "master_admin";
  const staff = role !== "resident";

  return (
    <aside className={`sidebar ${open ? "is-open" : ""}`}>
      <Brand logoUrl={logoUrl} onClick={() => onNavigate(navigationFor(role)[0].view)}/>

      {staff ? (
        <div className="sidebar-scope" title={master ? undefined : nameOf(municipalityId)}>
          <Icon name="building" size={18}/>
          <span>
            <strong>{master ? t("sidebar.allMunicipalities") : nameOf(municipalityId)}</strong>
            <small>{master ? t("sidebar.municipalityCount", { count: formatNumber(municipalities.length) }) : t("sidebar.teamWorkspace")}</small>
          </span>
        </div>
      ) : (
        <select className="municipality-picker" aria-label={t("sidebar.yourMunicipalityLabel")} value={municipalityId} onChange={event => onCityChange(event.target.value)}>
          {municipalities.map(item => <option key={item.id} value={item.id}>{pick(item.name)}</option>)}
        </select>
      )}

      <nav className="sidebar-nav" aria-label={t("sidebar.mainNavigation")}>
        {navigationFor(role).map(item => (
          <button key={item.view} type="button" className={`nav-link ${view === item.view ? "active" : ""}`} aria-current={view === item.view ? "page" : undefined} title={t(`nav.${item.view}`)} onClick={() => onNavigate(item.view)}>
            <Icon name={item.icon}/><span>{t(`nav.${item.view}`)}</span>
            {item.view === "mine" && myReportCount > 0 && <span className="nav-count">{formatNumber(myReportCount)}{reports.hasNextPage && "+"}</span>}
          </button>
        ))}
      </nav>

      <div className="sidebar-bottom">
        {!staff && (
          <div className="how-card">
            <HowItWorksArt/>
            <h3>{t("sidebar.howTitle")}</h3>
            <p>{t("sidebar.howText")}</p>
            <button type="button" className="button secondary compact" onClick={onHelp}>{t("sidebar.learnMore")} <Icon name="arrow" size={15}/></button>
          </div>
        )}
        <button type="button" className="nav-link" title={t("sidebar.help")} onClick={onHelp}><Icon name="help"/><span>{t("sidebar.help")}</span></button>
        <button type="button" className="nav-link" title={t("sidebar.logout")} onClick={onSignOut}><Icon name="logout"/><span>{t("sidebar.logout")}</span></button>
        <div className="profile">
          <span className="avatar">{person ? initials(person.displayName) : <Icon name="shield" size={18}/>}</span>
          <span><small>{t("sidebar.signedInAs")}</small><strong>{person?.displayName ?? t("sidebar.sessionAnonymous")}</strong></span>
        </div>
      </div>
    </aside>
  );
}
