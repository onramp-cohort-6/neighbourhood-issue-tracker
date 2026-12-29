"use client";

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
  view: View;
  open: boolean;
  onNavigate: (view: View) => void;
  onCityChange: (municipalityId: string) => void;
  onHelp: () => void;
  onSignOut: () => void;
};

export function Sidebar({ role, person, municipalityId, view, open, onNavigate, onCityChange, onHelp, onSignOut }: Props) {
  const { t, pick, formatNumber } = useI18n();
  const { items: municipalities, nameOf } = useMunicipalities();
  const reports = useMyReports();
  const myReportCount = reports.data?.pages.flatMap(page => page.items).length ?? 0;
  const master = role === "master_admin";
  const staff = role !== "resident";

  return (
    <aside className={`sidebar ${open ? "is-open" : ""}`}>
      <a href="#" className="brand" onClick={event => { event.preventDefault(); onNavigate(navigationFor(role)[0].view); }}>
        <span className="brand-mark"><Icon name="leaf" size={27}/></span>
        <span>{t("brand.name")}<span className="brand-dot">.</span><small>{t("brand.tagline")}</small></span>
      </a>

      {staff ? (
        <div className="sidebar-scope">
          <Icon name="building"/>
          <div>
            <span className="eyebrow">{t(master ? "sidebar.oversightScope" : "sidebar.assignedMunicipality")}</span>
            <strong>{master ? t("sidebar.allMunicipalities") : nameOf(municipalityId)}</strong>
            <small>{master ? t("sidebar.municipalityCount", { count: formatNumber(municipalities.length) }) : t("sidebar.teamWorkspace")}</small>
          </div>
        </div>
      ) : (
        <div className="municipality-picker">
          <span className="eyebrow">{t("sidebar.yourMunicipality")}</span>
          <div>
            <Icon name="building"/>
            <select aria-label={t("sidebar.yourMunicipalityLabel")} value={municipalityId} onChange={event => onCityChange(event.target.value)}>
              {municipalities.map(item => <option key={item.id} value={item.id}>{pick(item.name)}</option>)}
            </select>
            <span className="country-label">LB</span>
          </div>
        </div>
      )}

      <span className="nav-label">{t(master ? "sidebar.sectionOversight" : staff ? "sidebar.sectionOperations" : "sidebar.sectionNeighborhood")}</span>
      <nav aria-label={t("sidebar.mainNavigation")}>
        {navigationFor(role).map(item => (
          <button key={item.view} className={`nav-link ${view === item.view ? "active" : ""}`} aria-current={view === item.view ? "page" : undefined} onClick={() => onNavigate(item.view)}>
            <Icon name={item.icon}/><span>{t(`nav.${item.view}`)}</span>
            {item.view === "mine" && myReportCount > 0 && <span className="nav-count">{formatNumber(myReportCount)}{reports.hasNextPage && "+"}</span>}
          </button>
        ))}
      </nav>

      <div className="sidebar-bottom">
        {!staff && (
          <div className="together-card">
            <span className="mini-leaf"><Icon name="leaf" size={23}/></span>
            <h3 className="pre-line">{t("sidebar.togetherTitle")}</h3>
            <p>{t("sidebar.togetherText")}</p>
            <button onClick={onHelp}>{t("sidebar.howItWorks")} <Icon name="help" size={16}/></button>
          </div>
        )}
        <button className="nav-link" onClick={onHelp}><Icon name="help"/><span>{t("sidebar.help")}</span></button>
        <button className="nav-link" onClick={onSignOut}><Icon name="logout"/><span>{t("sidebar.logout")}</span></button>
        <div className="anonymous-profile">
          <span className="avatar"><Icon name="shield"/></span>
          <div><strong>{person?.displayName ?? t(`role.${role}`)}</strong><small>{person ? t(`role.${role}`) : t("sidebar.sessionAnonymous")}</small></div>
        </div>
      </div>
    </aside>
  );
}
