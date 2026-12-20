"use client";

import { useState } from "react";
import { NeighborhoodMap } from "@/components/map/neighborhood-map";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icon";
import { useI18n } from "@/i18n/provider";
import { defaultFilters, filterIssues, hasActiveFilters, type IssueFilters } from "@/lib/filtering";
import type { Issue, Municipality } from "@/lib/issues";
import { FiltersBar } from "./filters-bar";
import { IssueCard } from "./issue-card";
import { IssueTable } from "./issue-table";
import type { ResidentView } from "./page-heading";

type Props = {
  view: ResidentView;
  city: Municipality;
  /** Issues in the selected municipality. */
  issues: Issue[];
  supported: string[];
  onSupport: (id: string) => void;
  onSelect: (id: string) => void;
  onReport: () => void;
  onViewAll: () => void;
};

const OVERVIEW_LIMIT = 3;

/** Resident issue lists: cards, table or map, with filters. Filters reset when the view changes (the parent re-keys it). */
export function IssueBrowser({ view, city, issues, supported, onSupport, onSelect, onReport, onViewAll }: Props) {
  const { t, locale } = useI18n();
  const [filters, setFilters] = useState<IssueFilters>(defaultFilters);
  const [layout, setLayout] = useState<"grid" | "list">("grid");

  const scoped = issues.filter(issue => (view !== "mine" || issue.mine) && (view !== "supported" || supported.includes(issue.id)));
  const filtered = filterIssues(scoped, filters, locale);
  const filtering = hasActiveFilters(filters);
  const overview = view === "overview";
  const showMap = view === "map";
  const showTable = layout === "list" && !overview && !showMap;
  const visible = overview ? filtered.slice(0, OVERVIEW_LIMIT) : filtered;

  const emptyTitle = filtering ? t("empty.noMatch") : view === "mine" ? t("empty.mineTitle") : view === "supported" ? t("empty.supportedTitle") : t("empty.freshStart", { city: t(`municipality.${city}`) });
  const emptyText = view === "mine" && !filtering ? t("empty.mineText") : t("empty.defaultText");

  return (
    <section className={`issues-section ${overview ? "overview-issues" : ""}`}>
      <div className="section-header">
        <div>
          <h2>{t(`browser.${view}`)}<span className="count-badge">{filtered.length}</span></h2>
          {overview && <p>{t("browser.overviewSubtitle")}</p>}
        </div>
        {overview ? (
          <button className="text-button" onClick={onViewAll}>{t("browser.viewAll")} <Icon name="list" size={16}/></button>
        ) : (
          <div className="view-toggle">
            <button className={layout === "grid" ? "active" : ""} aria-label={t("browser.cardView")} onClick={() => setLayout("grid")}><Icon name="grid" size={18}/></button>
            <button className={layout === "list" ? "active" : ""} aria-label={t("browser.listView")} onClick={() => setLayout("list")}><Icon name="list" size={18}/></button>
          </div>
        )}
      </div>

      <FiltersBar filters={filters} onChange={setFilters}/>

      {showMap && (
        <div className="panel full-map">
          <NeighborhoodMap issues={filtered} municipality={city} onSelect={issue => onSelect(issue.id)} large/>
          <p className="map-disclaimer"><Icon name="help" size={15}/>{t("browser.mapDisclaimer")}</p>
        </div>
      )}

      {filtered.length === 0 ? (
        <EmptyState icon={view === "supported" ? "heart" : "pin"} title={emptyTitle} text={emptyText}>
          <button className="button secondary" onClick={() => (filtering ? setFilters(defaultFilters) : onReport())}>
            {t(filtering ? "empty.clearFilters" : "heading.report")}
          </button>
        </EmptyState>
      ) : showTable ? (
        <IssueTable issues={filtered} onSelect={issue => onSelect(issue.id)}/>
      ) : !showMap && (
        <div className="issue-grid">
          {visible.map(issue => <IssueCard key={issue.id} issue={issue} supported={supported.includes(issue.id)} onSupport={() => onSupport(issue.id)} onSelect={() => onSelect(issue.id)}/>)}
        </div>
      )}
    </section>
  );
}
