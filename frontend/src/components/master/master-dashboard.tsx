"use client";

import { useState } from "react";
import { StatusBadge } from "@/components/resident/status-badge";
import { useI18n } from "@/i18n/provider";
import { isOpen, isUrgent, localizedText, municipalities, type Issue, type Municipality } from "@/lib/issues";

type Props = { issues: Issue[]; onSelect: (issue: Issue) => void; onInspect: (city: Municipality) => void };
type SortKey = "workload" | "rate" | "name";

const columns = ["municipality", "total", "reported", "inProgress", "resolved", "urgent", "rate", "details"] as const;

export function MasterDashboard({ issues, onSelect, onInspect }: Props) {
  const { t, locale, formatNumber } = useI18n();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("workload");
  const [city, setCity] = useState<Municipality | "all">("all");

  const rows = municipalities
    .map(name => {
      const reports = issues.filter(issue => issue.municipality === name);
      const resolved = reports.filter(issue => issue.status === "resolved").length;
      return {
        name, label: t(`municipality.${name}`), total: reports.length, resolved,
        reported: reports.filter(issue => issue.status === "reported").length,
        progress: reports.filter(issue => issue.status === "inProgress").length,
        open: reports.length - resolved,
        urgent: reports.filter(isUrgent).length,
        rate: reports.length ? (resolved / reports.length) * 100 : null,
      };
    })
    .filter(row => row.label.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => sort === "rate" ? (b.rate ?? -1) - (a.rate ?? -1) : sort === "name" ? a.label.localeCompare(b.label, locale) : b.open - a.open);

  const resolved = issues.filter(issue => issue.status === "resolved").length;
  const urgent = issues.filter(issue => isUrgent(issue) && (city === "all" || issue.municipality === city));
  const metrics = [
    { key: "total", value: formatNumber(issues.length) },
    { key: "open", value: formatNumber(issues.filter(isOpen).length) },
    { key: "resolved", value: formatNumber(resolved) },
    { key: "rate", value: issues.length ? `${formatNumber(Math.round((resolved / issues.length) * 100))}%` : "—" },
  ] as const;

  return (
    <section className="operations master-dashboard">
      <header className="operations-heading">
        <div><span className="eyebrow">{t("master.eyebrow")}</span><h1>{t("master.title")}</h1><p>{t("master.text")}</p></div>
        <span className="master-scope">{t("master.scope", { count: municipalities.length })}</span>
      </header>

      <div className="operations-metrics">
        {metrics.map(metric => <div key={metric.key}><span>{t(`master.metrics.${metric.key}.label`)}</span><strong>{metric.value}</strong><small>{t(`master.metrics.${metric.key}.caption`)}</small></div>)}
      </div>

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
              <tr key={row.name}>
                <th scope="row">{row.label}</th><td>{row.total}</td><td>{row.reported}</td><td>{row.progress}</td><td>{row.resolved}</td><td>{row.urgent}</td>
                <td>{row.rate === null ? <span className="muted">{t("master.noReports")}</span> : (
                  <div className="performance-rate"><progress max={100} value={row.rate} aria-label={t("master.rateLabel", { city: row.label })}/><span>{formatNumber(Math.round(row.rate))}%</span></div>
                )}</td>
                <td><button className="text-button" onClick={() => onInspect(row.name)} aria-label={t("master.inspectLabel", { city: row.label })}>{t("master.inspect")}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="board-empty">{t("master.noMatch")}</p>}
      </div>

      <div className="board-heading"><div><h2>{t("master.attentionTitle")}</h2><p>{t("master.attentionText")}</p></div></div>
      <div className="operations-toolbar">
        <label>{t("master.municipality")}
          <select value={city} onChange={event => setCity(event.target.value as Municipality | "all")}>
            <option value="all">{t("sidebar.allMunicipalities")}</option>
            {municipalities.map(name => <option key={name} value={name}>{t(`municipality.${name}`)}</option>)}
          </select>
        </label>
        <span>{t("master.urgentCount", { count: formatNumber(urgent.length) })}</span>
      </div>
      <div className="master-urgent">
        {urgent.map(issue => (
          <button key={issue.id} className="work-card" onClick={() => onSelect(issue)}>
            <small>{t(`municipality.${issue.municipality}`)} / {issue.id}</small>
            <strong>{localizedText(issue, locale).title}</strong>
            <StatusBadge status={issue.status}/>
          </button>
        ))}
      </div>
      {urgent.length === 0 && <p className="board-empty">{t("master.noUrgent")}</p>}
      <p className="operations-note">{t("master.note")}</p>
    </section>
  );
}
