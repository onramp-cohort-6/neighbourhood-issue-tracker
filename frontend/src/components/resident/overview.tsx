"use client";

import { CityIllustration } from "@/components/map/illustrations";
import { NeighborhoodMap } from "@/components/map/neighborhood-map";
import { Icon, type IconName } from "@/components/ui/icon";
import { useI18n } from "@/i18n/provider";
import { localizedText, neighborhoodOf, statusClass, type Issue, type Municipality, type Status } from "@/lib/issues";

const activityIcon: Record<Status, IconName> = { resolved: "check", inProgress: "clock", reported: "pin" };
const stats = [
  { key: "reported", icon: "list", color: "green" },
  { key: "inProgress", icon: "clock", color: "amber" },
  { key: "resolved", icon: "circle", color: "mint" },
  { key: "support", icon: "people", color: "purple" },
] as const;

type Props = {
  issues: Issue[];
  city: Municipality;
  onSelectIssue: (id: string) => void;
  onOpenMap: () => void;
  onHelp: () => void;
};

export function Overview({ issues, city, onSelectIssue, onOpenMap, onHelp }: Props) {
  const { t, tr, locale, formatNumber } = useI18n();
  const cityName = t(`municipality.${city}`);
  const counts = {
    reported: issues.length,
    inProgress: issues.filter(issue => issue.status === "inProgress").length,
    resolved: issues.filter(issue => issue.status === "resolved").length,
    support: issues.reduce((sum, issue) => sum + issue.votes, 0),
  };
  // Show resolved work first, to celebrate progress.
  const recent = [...issues].sort((a, b) => Number(b.status === "resolved") - Number(a.status === "resolved")).slice(0, 3);

  return (
    <>
      <section className="welcome-banner">
        <div className="welcome-copy">
          <span className="eyebrow">{t("overview.bannerEyebrow")}</span>
          <h2 className="pre-line">{t("overview.bannerTitle")}</h2>
          <p className="pre-line">{t("overview.bannerText")}</p>
          <button className="text-button" onClick={onHelp}>{t("overview.seeHow")} <Icon name="help" size={16}/></button>
        </div>
        <CityIllustration/>
        <div className="banner-tag"><Icon name="shield" size={15}/>{t("overview.bannerTag")}</div>
      </section>

      <section className="stats-grid" aria-label={t("overview.statsLabel")}>
        {stats.map(stat => (
          <article className="stat-card" key={stat.key}>
            <div><span>{t(`overview.stats.${stat.key}.label`)}</span><strong>{formatNumber(counts[stat.key])}</strong></div>
            <span className={`stat-icon ${stat.color}`}><Icon name={stat.icon} size={22}/></span>
            <small>{t(`overview.stats.${stat.key}.caption`)}</small>
          </article>
        ))}
      </section>

      <div className="overview-middle">
        <section className="panel map-panel">
          <div className="section-header">
            <div><h2>{t("overview.mapTitle")}</h2><p>{t("overview.mapSubtitle")}</p></div>
            <button className="text-button" onClick={onOpenMap}>{t("overview.exploreMap")} <Icon name="map" size={16}/></button>
          </div>
          <NeighborhoodMap issues={issues} municipality={city} onSelect={issue => onSelectIssue(issue.id)}/>
        </section>

        <section className="panel activity-panel">
          <div className="section-header">
            <div><h2>{t("overview.activityTitle")}</h2><p>{t("overview.activitySubtitle", { city: cityName })}</p></div>
            <span className="activity-spark"><Icon name="spark"/></span>
          </div>
          <div className="activity-list">
            {recent.map(issue => (
              <button className="activity-item" key={issue.id} onClick={() => onSelectIssue(issue.id)}>
                <span className={`activity-icon ${statusClass[issue.status]}`}><Icon name={activityIcon[issue.status]} size={17}/></span>
                <span>
                  <strong>{t(`overview.activity.${issue.status}`)}</strong>
                  <span>{localizedText(issue, locale).title}</span>
                  <small>{neighborhoodOf(localizedText(issue, locale).location)} · {t("overview.demoUpdate")}</small>
                </span>
              </button>
            ))}
            {issues.length === 0 && <p className="muted">{t("overview.activityEmpty")}</p>}
          </div>
          <div className="community-footer">
            <span className="neighbor-avatars"><i>R</i><i>M</i><i>J</i></span>
            <p className="pre-line">{tr("overview.communityFooter", { city: cityName, strong: <strong key="s">{t("overview.communityStrong")}</strong> })}</p>
            <Icon name="heart" size={20}/>
          </div>
        </section>
      </div>
    </>
  );
}
