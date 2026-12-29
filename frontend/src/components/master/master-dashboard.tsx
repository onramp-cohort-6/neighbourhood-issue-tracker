"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { StatusBadge } from "@/components/resident/status-badge";
import { LoadMore } from "@/components/ui/load-more";
import { QueryState } from "@/components/ui/query-state";
import { useIssueList } from "@/hooks/use-public-issues";
import { useI18n } from "@/i18n/provider";
import { staffApi } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";

type Props = { onSelect: (issueId: string) => void; onInspect: (municipalityId: string) => void };
type SortKey = "workload" | "rate" | "name";

const columns = ["municipality", "total", "reported", "inProgress", "resolved", "urgent", "rate", "details"] as const;

export function MasterDashboard({ onSelect, onInspect }: Props) {
  const { t, pick, locale, formatNumber, formatDate } = useI18n();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("workload");
  const [city, setCity] = useState("");
  const overview = useQuery({ queryKey: ["admin", "overview"], queryFn: () => unwrap(staffApi.GET("/v1/admin/overview")) });
  const names = useQuery({ queryKey: ["admin", "municipalities"], queryFn: () => unwrap(staffApi.GET("/v1/admin/municipalities")) });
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
    { key: "total", value: formatNumber(total) },
    { key: "open", value: formatNumber(reports.reduce((sum, item) => sum + item.open, 0)) },
    { key: "resolved", value: formatNumber(resolved) },
    { key: "rate", value: total ? `${formatNumber(Math.round((resolved / total) * 100))}%` : "—" },
  ] as const;
  const attention = urgent.data?.pages.flatMap(page => page.items) ?? [];
  const error = overview.error ?? names.error;

  return (
    <section className="operations master-dashboard">
      <header className="operations-heading">
        <div><span className="eyebrow">{t("master.eyebrow")}</span><h1>{t("master.title")}</h1><p>{t("master.text")}</p></div>
        {names.data && <span className="master-scope">{t("master.scope", { count: formatNumber(municipalities.length) })}</span>}
      </header>

      {!overview.data || !names.data ? <QueryState isPending error={error} onRetry={() => { void overview.refetch(); void names.refetch(); }}/> : (
        <>
          <div className="operations-metrics">
            {metrics.map(metric => <div key={metric.key}><span>{t(`master.metrics.${metric.key}.label`)}</span><strong>{metric.value}</strong><small>{t(`master.metrics.${metric.key}.caption`)}</small></div>)}
          </div>
          {overview.data.unassignedReports > 0 && <div className="notice warning">{t("master.unassigned", { count: formatNumber(overview.data.unassignedReports) })}</div>}

          <div className="board-heading"><div><h2>{t("master.performanceTitle")}</h2><p>{t("master.performanceText")}</p></div></div>
          <div className="operations-toolbar">
            <label>{t("master.find")}<input type="search" placeholder={t("master.findPlaceholder")} value={query} onChange={event => setQuery(event.target.value)}/></label>
            <label>{t("master.sortBy")}
              <select value={sort} onChange={event => setSort(event.target.value as SortKey)}>
                {(["workload", "rate", "name"] as const).map(key => <option key={key} value={key}>{t(`master.sort.${key}`)}</option>)}
              </select>
            </label>
          </div>

          <div className="panel table-scroll master-table">
            <table>
              <caption className="sr-only">{t("master.tableCaption")}</caption>
              <thead><tr>{columns.map(column => <th key={column}>{t(`master.columns.${column}`)}</th>)}</tr></thead>
              <tbody>
                {rows.map(row => (
                  <tr key={row.municipalityId}>
                    <th scope="row">{row.label}</th><td>{formatNumber(row.total)}</td><td>{formatNumber(row.byStatus.reported)}</td><td>{formatNumber(row.inProgress)}</td><td>{formatNumber(row.byStatus.resolved)}</td><td>{formatNumber(row.urgent)}</td>
                    <td>{row.rate === null ? <span className="muted">{t("master.noReports")}</span> : (
                      <div className="performance-rate"><progress max={100} value={row.rate} aria-label={t("master.rateLabel", { city: row.label })}/><span>{formatNumber(Math.round(row.rate))}%</span></div>
                    )}</td>
                    <td><button className="text-button" onClick={() => onInspect(row.municipalityId)} aria-label={t("master.inspectLabel", { city: row.label })}>{t("master.inspect")}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length === 0 && <p className="board-empty">{t("master.noMatch")}</p>}
          </div>
        </>
      )}

      <div className="board-heading"><div><h2>{t("master.attentionTitle")}</h2><p>{t("master.attentionText")}</p></div></div>
      <div className="operations-toolbar">
        <label>{t("table.municipality")}
          <select value={city} onChange={event => setCity(event.target.value)}>
            <option value="">{t("sidebar.allMunicipalities")}</option>
            {municipalities.map(item => <option key={item.id} value={item.id}>{pick(item.name)}</option>)}
          </select>
        </label>
      </div>
      <QueryState isPending={urgent.isPending} error={urgent.error} onRetry={() => void urgent.refetch()}/>
      <div className="master-urgent">
        {attention.map(issue => (
          <button key={issue.id} className="work-card" onClick={() => onSelect(issue.id)}>
            <small>{nameOf(issue.municipalityId)} / <span dir="ltr">{issue.refCode}</span> / {formatDate(issue.reportedAt)}</small>
            <strong>{pick(issue.title)}</strong>
            <StatusBadge status={issue.status}/>
          </button>
        ))}
      </div>
      {urgent.data && attention.length === 0 && <p className="board-empty">{t("master.noUrgent")}</p>}
      <LoadMore query={urgent}/>
    </section>
  );
}
