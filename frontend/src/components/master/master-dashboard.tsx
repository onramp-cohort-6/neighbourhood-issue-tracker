"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { StatusBadge } from "@/components/resident/status-badge";
import { CategoryDonut, TrendChart } from "@/components/ui/charts";
import { Icon } from "@/components/ui/icon";
import { LoadMore } from "@/components/ui/load-more";
import { QueryState } from "@/components/ui/query-state";
import { useIssueList, useIssueStats } from "@/hooks/use-public-issues";
import { useI18n } from "@/i18n/provider";
import { staffApi } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { fullDate } from "./full-date";
import { UnassignedReports } from "./unassigned-reports";

type Props = { onSelect: (issueId: string) => void; onInspect: (municipalityId: string) => void };
type SortKey = "workload" | "rate" | "name";

const columns = ["municipality", "total", "reported", "inProgress", "resolved", "urgent", "needsReview", "oldestOpen", "rate", "details"] as const;
/** The public lists follow the municipalities' data within seconds. Past a minute, the worker is down or stuck. */
const INDEX_LAG_WORTH_SAYING_SECONDS = 60;

export function MasterDashboard({ onSelect, onInspect }: Props) {
  const { t, pick, locale, formatNumber, formatDate } = useI18n();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("workload");
  const [city, setCity] = useState("");
  // The notices below tell of reports that are stuck: a dashboard left open has to notice them by itself.
  const overview = useQuery({ queryKey: ["admin", "overview"], queryFn: () => unwrap(staffApi.GET("/v1/admin/overview")), refetchInterval: 60_000 });
  const names = useQuery({ queryKey: ["admin", "municipalities"], queryFn: () => unwrap(staffApi.GET("/v1/admin/municipalities")) });
  const stats = useIssueStats().data;
  const urgent = useIssueList({ municipalityId: city || undefined, severity: ["critical", "high"], status: ["reported", "acknowledged", "in_progress"], sort: "severity" });

  const municipalities = names.data?.items ?? [];
  const nameOf = (id: string) => pick(municipalities.find(item => item.id === id)?.name) || id;
  const reports = overview.data?.municipalities ?? [];
  const rows = reports
    .map(item => ({
      ...item,
      label: nameOf(item.municipalityId),
      inProgress: item.byStatus.acknowledged + item.byStatus.in_progress,
      rate: item.total ? (item.byStatus.resolved / item.total) * 100 : null,
    }))
    .filter(row => row.label.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => sort === "rate" ? (b.rate ?? -1) - (a.rate ?? -1) : sort === "name" ? a.label.localeCompare(b.label, locale) : b.open - a.open);

  const total = reports.reduce((sum, item) => sum + item.total, 0);
  const resolved = reports.reduce((sum, item) => sum + item.byStatus.resolved, 0);
  const metrics = [
    { key: "municipalities", icon: "building", color: "", value: formatNumber(reports.length) },
    { key: "total", icon: "list", color: "slate", value: formatNumber(total) },
    { key: "resolved", icon: "check", color: "mint", value: formatNumber(resolved) },
    { key: "rate", icon: "chart", color: "purple", value: total ? `${formatNumber(Math.round((resolved / total) * 100))}%` : "—" },
  ] as const;
  const attention = urgent.data?.pages.flatMap(page => page.items) ?? [];
  const error = overview.error ?? names.error;
  const indexLag = overview.data?.indexLagSeconds ?? 0;

  return (
    <section className="dashboard">
      <header className="page-heading"><div><h1>{t("master.title")}</h1><p>{t("master.text")}</p></div></header>

      {!overview.data || !names.data ? <QueryState isPending error={error} onRetry={() => { void overview.refetch(); void names.refetch(); }}/> : (
        <>
          <div className="stats-grid">
            {metrics.map(metric => (
              <article className="stat-card" key={metric.key}>
                <span className={`stat-icon ${metric.color}`}><Icon name={metric.icon} size={21}/></span>
                <div><strong>{metric.value}</strong><span>{t(`master.metrics.${metric.key}.label`)}</span></div>
              </article>
            ))}
          </div>
          {overview.data.unassignedReports > 0 && <div className="notice warning"><Icon name="alert"/><p>{t("master.unassigned", { count: formatNumber(overview.data.unassignedReports) })}</p></div>}
          {overview.data.givenUpReports > 0 && <div className="notice warning"><Icon name="alert"/><p>{t("master.givenUp", { count: formatNumber(overview.data.givenUpReports) })}</p></div>}
          {indexLag > INDEX_LAG_WORTH_SAYING_SECONDS && <div className="notice warning"><Icon name="clock"/><p>{t("master.indexLag", { minutes: formatNumber(Math.ceil(indexLag / 60)) })}</p></div>}
          {overview.data.unassignedReports > 0 && <UnassignedReports/>}

          <div className="dashboard-grid">
            <section className="panel">
              <div className="panel-header"><div><h2>{t("master.trendTitle")}</h2><p>{t("master.trendText")}</p></div></div>
              <div className="panel-body">{stats ? <TrendChart points={stats.trend}/> : <p className="loading-note">{t("common.loading")}</p>}</div>
            </section>
            <section className="panel">
              <div className="panel-header"><h2>{t("master.categoryTitle")}</h2></div>
              <div className="panel-body">{stats ? <CategoryDonut counts={stats.byCategory}/> : <p className="loading-note">{t("common.loading")}</p>}</div>
            </section>
          </div>

          <section className="panel">
          <div className="panel-header">
            <div><h2>{t("master.performanceTitle")}</h2><p>{t("master.performanceText")}</p></div>
            <div className="filters">
              <label className="search-field"><Icon name="search" size={17}/><span className="sr-only">{t("master.find")}</span><input type="search" placeholder={t("master.findPlaceholder")} value={query} onChange={event => setQuery(event.target.value)}/></label>
              <select aria-label={t("master.sortBy")} value={sort} onChange={event => setSort(event.target.value as SortKey)}>
                {(["workload", "rate", "name"] as const).map(key => <option key={key} value={key}>{t(`master.sort.${key}`)}</option>)}
              </select>
            </div>
          </div>

          <div className="table-scroll master-table">
            <table>
              <caption className="sr-only">{t("master.tableCaption")}</caption>
              <thead><tr>{columns.map(column => <th key={column}>{t(`master.columns.${column}`)}</th>)}</tr></thead>
              <tbody>
                {rows.map(row => (
                  <tr key={row.municipalityId}>
                    <th scope="row">{row.label}</th><td>{formatNumber(row.total)}</td><td>{formatNumber(row.byStatus.reported)}</td><td>{formatNumber(row.inProgress)}</td><td>{formatNumber(row.byStatus.resolved)}</td><td>{formatNumber(row.urgent)}</td>
                    <td>{formatNumber(row.needsReview)}</td><td>{row.oldestOpenAt ? fullDate(locale, row.oldestOpenAt) : <span className="muted">—</span>}</td>
                    <td>{row.rate === null ? <span className="muted">{t("master.noReports")}</span> : (
                      <div className="performance-rate"><progress max={100} value={row.rate} aria-label={t("master.rateLabel", { city: row.label })}/><span>{formatNumber(Math.round(row.rate))}%</span></div>
                    )}</td>
                    <td><button type="button" className="text-button" onClick={() => onInspect(row.municipalityId)} aria-label={t("master.inspectLabel", { city: row.label })}>{t("master.inspect")}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length === 0 && <p className="board-empty">{t("master.noMatch")}</p>}
          </div>
          </section>
        </>
      )}

      <section className="panel">
      <div className="panel-header">
        <div><h2><Icon name="alert" size={18}/> {t("master.attentionTitle")}</h2><p>{t("master.attentionText")}</p></div>
        <div className="filters">
          <select aria-label={t("table.municipality")} value={city} onChange={event => setCity(event.target.value)}>
            <option value="">{t("sidebar.allMunicipalities")}</option>
            {municipalities.map(item => <option key={item.id} value={item.id}>{pick(item.name)}</option>)}
          </select>
        </div>
      </div>
      <div className="panel-body">
      <QueryState isPending={urgent.isPending} error={urgent.error} onRetry={() => void urgent.refetch()}/>
      <div className="attention-list">
        {attention.map(issue => (
          <button type="button" key={issue.id} className="attention-item" onClick={() => onSelect(issue.id)}>
            <span className="stat-icon red"><Icon name="alert" size={18}/></span>
            <span><strong>{pick(issue.title)}</strong><small>{nameOf(issue.municipalityId)} · <span dir="ltr">{issue.refCode}</span> · {formatDate(issue.reportedAt)}</small></span>
            <StatusBadge status={issue.status}/>
          </button>
        ))}
      </div>
      {urgent.data && attention.length === 0 && <p className="board-empty">{t("master.noUrgent")}</p>}
      <LoadMore query={urgent}/>
      </div>
      </section>
    </section>
  );
}
