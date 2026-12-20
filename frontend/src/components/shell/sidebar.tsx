"use client";

import { Icon } from "@/components/ui/icon";
import { useI18n } from "@/i18n/provider";
import { municipalities, type Municipality } from "@/lib/issues";
import { isStaff, type Role } from "@/lib/session";
import { navigationFor, type View } from "./views";

type Props = {
  role: Role;
  email?: string;
  city: Municipality;
  view: View;
  open: boolean;
  myReportCount: number;
  onNavigate: (view: View) => void;
  onCityChange: (city: Municipality) => void;
  onHelp: () => void;
  onSignOut: () => void;
};

export function Sidebar({ role, email, city, view, open, myReportCount, onNavigate, onCityChange, onHelp, onSignOut }: Props) {
  const { t } = useI18n();
  const master = role === "master";
  const staff = isStaff(role);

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
            <strong>{master ? t("sidebar.allMunicipalities") : t(`municipality.${city}`)}</strong>
            <small>{master ? t("sidebar.municipalityCount", { count: municipalities.length }) : t("sidebar.teamWorkspace")}</small>
          </div>
        </div>
      ) : (
        <div className="municipality-picker">
          <span className="eyebrow">{t("sidebar.yourMunicipality")}</span>
          <div>
            <Icon name="building"/>
            <select aria-label={t("sidebar.yourMunicipalityLabel")} value={city} onChange={event => onCityChange(event.target.value as Municipality)}>
              {municipalities.map(item => <option key={item} value={item}>{t(`municipality.${item}`)}</option>)}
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
            {item.view === "mine" && myReportCount > 0 && <span className="nav-count">{myReportCount}</span>}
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
          <div><strong>{t(`role.${role}`)}</strong><small dir="ltr">{email ?? t("sidebar.sessionAnonymous")}</small></div>
        </div>
      </div>
    </aside>
  );
}
