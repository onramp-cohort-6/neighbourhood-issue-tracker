"use client";

import { CityIllustration } from "@/components/map/illustrations";
import { NeighborhoodMap } from "@/components/map/neighborhood-map";
import { Icon, type IconName } from "@/components/ui/icon";
import { useIssueList, useIssueStats } from "@/hooks/use-public-issues";
import { useI18n } from "@/i18n/provider";
import { errorText } from "@/lib/api/errors";
import type { PublicIssue } from "@/lib/api/types";
import { stageStatuses, statusClass, type Stage } from "@/lib/issues";

const activityIcon: Record<Stage, IconName> = { resolved: "check", inProgress: "clock", reported: "pin" };
const stats = [
  { key: "reported", icon: "list", color: "green" },
  { key: "inProgress", icon: "clock", color: "amber" },
  { key: "resolved", icon: "circle", color: "mint" },
  { key: "support", icon: "people", color: "purple" },
] as const;

const ACTIVITY_LIMIT = 3;
const noIssues: PublicIssue[] = [];
const stageOf = (issue: PublicIssue): Stage =>
  stageStatuses.resolved.includes(issue.status) ? "resolved" : stageStatuses.inProgress.includes(issue.status) ? "inProgress" : "reported";

type Props = { municipalityId: string; cityName: string; onSelect: (id: string) => void; onOpenMap: () => void; onHelp: () => void };

export function Overview({ municipalityId, cityName, onSelect, onOpenMap, onHelp }: Props) {
  const { t, tr, pick, formatNumber, formatDate } = useI18n();
  const { data: numbers, error } = useIssueStats(municipalityId);
  const recent = useIssueList({ municipalityId, limit: 50 }).data?.pages[0].items ?? noIssues;
  const resolved = useIssueList({ municipalityId, status: ["resolved"], limit: ACTIVITY_LIMIT }).data?.pages[0].items ?? noIssues;
  // Show resolved work first, to celebrate progress.
  const activity = [...resolved, ...recent.filter(issue => issue.status !== "resolved")].slice(0, ACTIVITY_LIMIT);

  const counts = numbers && {
    reported: numbers.total,
    inProgress: numbers.byStatus.acknowledged + numbers.byStatus.in_progress,
    resolved: numbers.byStatus.resolved,
    support: numbers.upvotes + numbers.total,
  };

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

      {error && <div className="notice warning" role="alert">{errorText(error, t)}</div>}
      <section className="stats-grid" aria-label={t("overview.statsLabel")}>
        {stats.map(stat => (
          <article className="stat-card" key={stat.key}>
            <div><span>{t(`overview.stats.${stat.key}.label`)}</span><strong>{counts ? formatNumber(counts[stat.key]) : "—"}</strong></div>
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
          <NeighborhoodMap issues={recent} fitTo={recent} cityName={cityName} onSelect={onSelect}/>
        </section>

        <section className="panel activity-panel">
          <div className="section-header">
            <div><h2>{t("overview.activityTitle")}</h2><p>{t("overview.activitySubtitle", { city: cityName })}</p></div>
            <span className="activity-spark"><Icon name="spark"/></span>
          </div>
          <div className="activity-list">
            {activity.map(issue => (
              <button className="activity-item" key={issue.id} onClick={() => onSelect(issue.id)}>
                <span className={`activity-icon ${statusClass[issue.status]}`}><Icon name={activityIcon[stageOf(issue)]} size={17}/></span>
                <span>
                  <strong>{t(`overview.activity.${stageOf(issue)}`)}</strong>
                  <span>{pick(issue.title)}</span>
                  <small>{t("overview.reportedOn", { date: formatDate(issue.reportedAt) })}</small>
                </span>
              </button>
            ))}
            {counts?.reported === 0 && <p className="muted">{t("overview.activityEmpty")}</p>}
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
