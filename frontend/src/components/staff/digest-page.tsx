"use client";

import { CategoryDonut, TrendChart } from "@/components/ui/charts";
import { QueryState } from "@/components/ui/query-state";
import { useDigests } from "@/hooks/use-follow";
import { useIssueStats } from "@/hooks/use-public-issues";
import { useI18n } from "@/i18n/provider";

/** For managers and viewers: the last 30 days as charts, then each week in figures with a few sentences about it. */
export function DigestPage({ cityName, municipalityId }: { cityName: string; municipalityId: string }) {
  const { t, pick, formatDate, formatNumber } = useI18n();
  const digests = useDigests();
  const items = digests.data?.items ?? [];
  const stats = useIssueStats(municipalityId).data;

  return (
    <section className="operations">
      <header className="operations-heading">
        <div><span className="eyebrow">{t("digest.eyebrow", { city: cityName })}</span><h1>{t("digest.title")}</h1><p>{t("digest.text")}</p></div>
      </header>
      {stats && (
        <div className="dashboard-grid">
          <section className="panel">
            <div className="panel-header"><div><h2>{t("master.trendTitle")}</h2><p>{t("master.trendText")}</p></div></div>
            <div className="panel-body"><TrendChart points={stats.trend}/></div>
          </section>
          <section className="panel">
            <div className="panel-header"><h2>{t("master.categoryTitle")}</h2></div>
            <div className="panel-body"><CategoryDonut counts={stats.byCategory}/></div>
          </section>
        </div>
      )}
      <QueryState isPending={digests.isPending} error={digests.error} onRetry={() => void digests.refetch()}/>
      {digests.data && items.length === 0 && <p className="panel empty-note">{t("digest.empty")}</p>}
      {items.map(({ weekStart, figures, summary }) => {
        const facts = [
          ["reported", figures.totals.reported], ["resolved", figures.totals.resolved], ["open", figures.totals.open],
          ["overdue", figures.totals.overdue], ["urgent", figures.urgentOpen],
        ] as const;
        return (
          <article className="panel digest-card" key={weekStart}>
            <h2>{t("digest.week", { from: formatDate(figures.period.from), to: formatDate(figures.period.to) })}</h2>
            <p className="digest-summary">{pick(summary)}</p>
            <dl className="digest-figures">
              {facts.map(([name, value]) => <div key={name}><dt>{t(`digest.figures.${name}`)}</dt><dd>{formatNumber(value)}</dd></div>)}
              {figures.medianHoursToResolve !== null && <div><dt>{t("digest.figures.median")}</dt><dd>{t("digest.hours", { count: formatNumber(Math.round(figures.medianHoursToResolve)) })}</dd></div>}
            </dl>
            {figures.topCategories.length > 0 && <p className="hazards">{t("digest.top")} {figures.topCategories.map(category => <span key={category} className="category-tag">{t(`category.${category}`)}</span>)}</p>}
            {figures.oldestOpen && <p className="muted">{t("digest.oldest", { code: figures.oldestOpen.refCode, title: pick(figures.oldestOpen.title), days: formatNumber(figures.oldestOpen.daysOpen) })}</p>}
          </article>
        );
      })}
    </section>
  );
}
