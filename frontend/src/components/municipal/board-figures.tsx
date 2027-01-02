"use client";

import { Icon } from "@/components/ui/icon";
import { useI18n } from "@/i18n/provider";
import type { DashboardSummary } from "@/lib/api/types";
import { categoryIcons } from "@/lib/issues";

const HOURS_SHOWN_UP_TO = 48;

/** How the municipality did over the last 30 days: what was resolved, which share, and how fast. */
export function BoardFigures({ summary }: { summary: DashboardSummary }) {
  const { t, formatNumber } = useI18n();
  const duration = (hours: number | null) => hours === null ? "—"
    : hours < HOURS_SHOWN_UP_TO ? t("digest.hours", { count: formatNumber(Math.round(hours)) })
    : t("work.figures.days", { count: formatNumber(Math.round(hours / 24)) });
  const figures = [
    ["resolved", formatNumber(summary.resolvedLast30Days)],
    ["rate", summary.resolutionRate === null ? "—" : `${formatNumber(Math.round(summary.resolutionRate * 100))}%`],
    ["median", duration(summary.medianHoursToResolve)],
    ["average", duration(summary.averageHoursToResolve)],
  ] as const;

  return (
    <section className="panel board-figures" aria-labelledby="board-figures-title">
      <h2 id="board-figures-title">{t("work.figures.title")}</h2>
      <dl className="digest-figures">
        {figures.map(([name, value]) => <div key={name}><dt>{t(`work.figures.${name}`)}</dt><dd>{value}</dd></div>)}
      </dl>
    </section>
  );
}

/** The latest new issues, status changes and supports. Each line opens its issue. */
export function RecentActivity({ items, onSelect }: { items: DashboardSummary["recentActivity"]; onSelect: (issueId: string) => void }) {
  const { t, pick, formatDateTime } = useI18n();
  return (
    <section className="panel">
      <div className="panel-header"><div><h2>{t("work.activity.title")}</h2><p>{t("work.activity.text")}</p></div></div>
      <div className="panel-body attention-list">
        {items.map(item => (
          <button type="button" key={item.id} className="attention-item" onClick={() => onSelect(item.issueId)}>
            <span className={`stat-icon ${item.toStatus === "resolved" ? "mint" : item.type === "upvoted" ? "red" : "slate"}`}>
              <Icon name={item.toStatus === "resolved" ? "check" : item.type === "upvoted" ? "heart" : categoryIcons[item.category]} size={18}/>
            </span>
            <span>
              <strong>{pick(item.title)}</strong>
              <small>
                {item.type === "status_changed" && item.toStatus ? t("work.activity.status_changed", { status: t(`status.${item.toStatus}`) }) : t(`work.activity.${item.type !== "upvoted" ? "created" : item.actorType === "resident" ? "upvoted" : "merged"}`)}
                {" · "}<span dir="ltr">{item.refCode}</span>
              </small>
            </span>
            <time dateTime={item.at}>{formatDateTime(item.at)}</time>
          </button>
        ))}
        {items.length === 0 && <p className="board-empty">{t("work.activity.empty")}</p>}
      </div>
    </section>
  );
}
