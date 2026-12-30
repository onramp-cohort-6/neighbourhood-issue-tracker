"use client";

import { TownIllustration } from "@/components/map/illustrations";
import { NeighborhoodMap } from "@/components/map/neighborhood-map";
import { Icon, type IconName } from "@/components/ui/icon";
import { useIssueList, useIssueStats } from "@/hooks/use-public-issues";
import { useI18n } from "@/i18n/provider";
import { errorText } from "@/lib/api/errors";
import type { PublicIssue } from "@/lib/api/types";
import { categoryIcons, supportersOf } from "@/lib/issues";
import { StatusBadge } from "./status-badge";

const stats = [
  { key: "reported", icon: "list", color: "" },
  { key: "inProgress", icon: "clock", color: "amber" },
  { key: "resolved", icon: "check", color: "mint" },
  { key: "support", icon: "heart", color: "red" },
] as const satisfies readonly { key: string; icon: IconName; color: string }[];

const WINS = 3;
const LATEST = 5;
const noIssues: PublicIssue[] = [];

type Props = {
  municipalityId: string;
  cityName: string;
  supported: string[];
  onSupport: (id: string) => void;
  onSelect: (id: string) => void;
  onReport: () => void;
  onOpenMap: () => void;
  onViewAll: () => void;
};

/** The resident's home: what the municipality looks like today, and the way in to reporting. */
export function Overview({ municipalityId, cityName, supported, onSupport, onSelect, onReport, onOpenMap, onViewAll }: Props) {
  const { t, pick, formatNumber, formatDate } = useI18n();
  const { data: numbers, error } = useIssueStats(municipalityId);
  const recent = useIssueList({ municipalityId, limit: 50 }).data?.pages[0].items ?? noIssues;
  const wins = useIssueList({ municipalityId, status: ["resolved"], limit: WINS }).data?.pages[0].items ?? noIssues;

  const counts = numbers && {
    reported: numbers.total,
    inProgress: numbers.byStatus.acknowledged + numbers.byStatus.in_progress,
    resolved: numbers.byStatus.resolved,
    support: numbers.upvotes + numbers.total,
  };

  return (
    <>
      <section className="hero">
        <div className="hero-copy">
          <h1>{t("overview.welcome")} <span aria-hidden="true">👋</span></h1>
          <p>{t("overview.welcomeText")}</p>
          <button type="button" className="button primary" onClick={onReport}>{t("heading.report")} <Icon name="plus" size={18}/></button>
        </div>
        <TownIllustration/>
      </section>

      {error && <div className="notice warning" role="alert">{errorText(error, t)}</div>}
      <section className="stats-grid" aria-label={t("overview.statsLabel")}>
        {stats.map(stat => (
          <article className="stat-card" key={stat.key}>
            <span className={`stat-icon ${stat.color}`}><Icon name={stat.icon} size={21}/></span>
            <div><strong>{counts ? formatNumber(counts[stat.key]) : "—"}</strong><span>{t(`overview.stats.${stat.key}.label`)}</span></div>
          </article>
        ))}
      </section>

      <div className="overview-grid">
        <section className="panel">
          <div className="panel-header">
            <h2>{t("overview.mapTitle")}</h2>
            <button type="button" className="text-button" onClick={onOpenMap}>{t("overview.exploreMap")} <Icon name="arrow" size={15}/></button>
          </div>
          <div className="panel-body"><NeighborhoodMap issues={recent} fitTo={recent} cityName={cityName} onSelect={onSelect}/></div>
        </section>

        <section className="panel">
          <div className="panel-header"><h2>{t("overview.winsTitle")} <span aria-hidden="true">🏆</span></h2></div>
          <div className="panel-body wins-list">
            {wins.map(issue => (
              <button type="button" className="win-item" key={issue.id} onClick={() => onSelect(issue.id)}>
                <span className="thumb"><Icon name={categoryIcons[issue.category]} size={20}/></span>
                <span>
                  <strong>{pick(issue.title)}</strong>
                  <small>{t("overview.winText", { category: t(`category.${issue.category}`) })}</small>
                </span>
                <time dateTime={issue.reportedAt}>{formatDate(issue.reportedAt)}</time>
              </button>
            ))}
            {wins.length === 0 && <p className="muted">{t("overview.winsEmpty")}</p>}
          </div>
        </section>
      </div>

      <section className="panel">
        <div className="panel-header">
          <h2>{t("overview.latestTitle")}</h2>
          <button type="button" className="text-button" onClick={onViewAll}>{t("browser.viewAll")} <Icon name="arrow" size={15}/></button>
        </div>
        <div className="panel-body issue-rows">
          {recent.slice(0, LATEST).map(issue => {
            const mine = supported.includes(issue.id);
            return (
              <div className="issue-row" key={issue.id}>
                <button type="button" className="issue-row-main" onClick={() => onSelect(issue.id)}>
                  <span className="thumb"><Icon name={categoryIcons[issue.category]} size={20}/></span>
                  <span><strong>{pick(issue.title)}</strong><small>{t(`category.${issue.category}`)} · <span dir="ltr">{issue.refCode}</span></small></span>
                </button>
                <StatusBadge status={issue.status}/>
                <time dateTime={issue.reportedAt}>{formatDate(issue.reportedAt)}</time>
                <span className="issue-row-count"><Icon name="people" size={15}/>{formatNumber(supportersOf(issue))}</span>
                <button type="button" className={`button compact ${mine ? "supported" : "secondary"}`} aria-pressed={mine} disabled={issue.status === "resolved" && !mine} onClick={() => onSupport(issue.id)}>
                  {t(mine ? "issue.supported" : "issue.support")} <Icon name={mine ? "check" : "heart"} size={15}/>
                </button>
              </div>
            );
          })}
          {numbers?.total === 0 && <p className="muted">{t("overview.activityEmpty")}</p>}
        </div>
      </section>
    </>
  );
}
