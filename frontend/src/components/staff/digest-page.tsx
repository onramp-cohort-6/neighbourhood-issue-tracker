"use client";

import { useMutation } from "@tanstack/react-query";
import { CategoryDonut, TrendChart } from "@/components/ui/charts";
import { QueryState } from "@/components/ui/query-state";
import { useDigests } from "@/hooks/use-follow";
import { useIssueStats } from "@/hooks/use-public-issues";
import { useI18n, useT } from "@/i18n/provider";
import { staffApi } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";

/**
 * The code of an issue a summary talks about, as a way to open it. A summary keeps codes, not ids,
 * so the issue is looked up when someone asks for it. It may have left the municipality since.
 */
function RefCode({ code, onSelect }: { code: string; onSelect: (issueId: string) => void }) {
  const t = useT();
  const find = useMutation({
    mutationFn: () => unwrap(staffApi.GET("/v1/staff/issues", { params: { query: { search: code, limit: 5 } } })),
    onSuccess: page => { const issue = page.items.find(item => item.refCode === code); if (issue) onSelect(issue.id); },
  });
  const gone = find.isError || (find.data !== undefined && !find.data.items.some(item => item.refCode === code));
  return <><button type="button" className="text-button" dir="ltr" disabled={find.isPending} onClick={() => find.mutate()}>{code}</button>{gone && <small className="muted"> ({t("digest.issueGone")})</small>}</>;
}

/** For managers and viewers: the last 30 days as charts, then each week in figures with a few sentences about it. */
export function DigestPage({ cityName, municipalityId, onSelect }: { cityName: string; municipalityId: string; onSelect: (issueId: string) => void }) {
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
      {items.map(({ weekStart, figures, headline, summary, highlights }) => {
        // The week before is only known for what came in and what was resolved.
        const facts = [
          ["reported", figures.totals.reported, figures.previous?.reported], ["resolved", figures.totals.resolved, figures.previous?.resolved],
          ["open", figures.totals.open, undefined], ["overdue", figures.totals.overdue, undefined], ["urgent", figures.urgentOpen, undefined],
        ] as const;
        return (
          <article className="panel digest-card" key={weekStart}>
            <h2>{t("digest.week", { from: formatDate(figures.period.from), to: formatDate(figures.period.to) })}</h2>
            {headline && <p className="digest-headline">{pick(headline)}</p>}
            <p className="digest-summary">{pick(summary)}</p>
            {highlights.length > 0 && (
              <div>
                <h3>{t("digest.highlights")}</h3>
                <ul className="digest-list">
                  {highlights.map((item, index) => <li key={index}>{pick(item.text)} {item.refCodes.map(code => <span key={code}><RefCode code={code} onSelect={onSelect}/>{" "}</span>)}</li>)}
                </ul>
              </div>
            )}
            <dl className="digest-figures">
              {facts.map(([name, value, before]) => (
                <div key={name}>
                  <dt>{t(`digest.figures.${name}`)}</dt><dd>{formatNumber(value)}</dd>
                  {before !== undefined && <small>{t("digest.previous", { count: formatNumber(before) })}</small>}
                </div>
              ))}
              {figures.medianHoursToResolve !== null && <div><dt>{t("digest.figures.median")}</dt><dd>{t("digest.hours", { count: formatNumber(Math.round(figures.medianHoursToResolve)) })}</dd></div>}
            </dl>
            {figures.topCategories.length > 0 && <p className="hazards">{t("digest.top")} {figures.topCategories.map(category => <span key={category} className="category-tag">{t(`category.${category}`)}</span>)}</p>}
            {figures.hotspots.length > 0 && <p className="hazards">{t("digest.hotspots")} {figures.hotspots.map((spot, index) => <span key={index} className="category-tag">{spot.area} · {formatNumber(spot.reported)}</span>)}</p>}
            {figures.overdueIssues.length > 0 && (
              <details className="digest-overdue">
                <summary>{t("digest.overdueList", { count: formatNumber(figures.totals.overdue) })}</summary>
                <ul className="digest-list">
                  {figures.overdueIssues.map(item => (
                    <li key={item.refCode}><RefCode code={item.refCode} onSelect={onSelect}/> · {pick(item.title)} · {t(`category.${item.category}`)} · {t("digest.daysOpen", { days: formatNumber(item.daysOpen) })}</li>
                  ))}
                </ul>
              </details>
            )}
            {figures.oldestOpen && <p className="muted">{t("digest.oldest", { code: figures.oldestOpen.refCode, title: pick(figures.oldestOpen.title), days: formatNumber(figures.oldestOpen.daysOpen) })}</p>}
          </article>
        );
      })}
    </section>
  );
}
