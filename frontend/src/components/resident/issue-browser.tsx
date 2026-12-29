"use client";

import { useState } from "react";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icon";
import { LoadMore } from "@/components/ui/load-more";
import { QueryState } from "@/components/ui/query-state";
import { useDebounced } from "@/hooks/use-debounced";
import { useIssueList } from "@/hooks/use-public-issues";
import { useI18n } from "@/i18n/provider";
import { defaultFilters, FiltersBar, hasActiveFilters, type IssueFilters } from "./filters-bar";
import { IssueCard } from "./issue-card";
import { IssueTable } from "./issue-table";

type Props = {
  view: "overview" | "explore" | "supported";
  municipalityId: string;
  cityName: string;
  supported: string[];
  onSupport?: (id: string) => void;
  onSelect: (id: string) => void;
  onReport?: () => void;
  onViewAll?: () => void;
};

const OVERVIEW_LIMIT = 3;
/** The API looks up at most this many issues by ID. The newest supports come first. */
const MAX_IDS = 100;

/** Resident issue lists, as cards or a table, with filters. Filters reset when the view changes (the parent re-keys it). */
export function IssueBrowser({ view, municipalityId, cityName, supported, onSupport, onSelect, onReport, onViewAll }: Props) {
  const { t, formatNumber } = useI18n();
  const [filters, setFilters] = useState<IssueFilters>(defaultFilters);
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const search = useDebounced(filters.search.trim());

  const overview = view === "overview";
  const ofSupported = view === "supported";
  const nothingSupported = ofSupported && supported.length === 0;
  const query = useIssueList({
    ...(ofSupported ? { ids: supported.slice(0, MAX_IDS) } : { municipalityId }),
    search,
    status: filters.status === "all" ? undefined : [filters.status],
    category: filters.category === "all" ? undefined : [filters.category],
    sort: filters.sort,
    limit: overview ? OVERVIEW_LIMIT : 24,
  }, !nothingSupported);
  // An issue whose support was just taken back is still in the last answer.
  const issues = nothingSupported ? [] : (query.data?.pages.flatMap(page => page.items) ?? []).filter(issue => !ofSupported || supported.includes(issue.id));

  const filtering = hasActiveFilters(filters);
  const waiting = !nothingSupported && (query.isPending || Boolean(query.error));
  const emptyTitle = filtering ? t("empty.noMatch") : ofSupported ? t("empty.supportedTitle") : t("empty.freshStart", { city: cityName });

  return (
    <section className={`issues-section ${overview ? "overview-issues" : ""}`}>
      <div className="section-header">
        <div>
          <h2>{t(`browser.${view}`)}{!overview && issues.length > 0 && <span className="count-badge">{formatNumber(issues.length)}{query.hasNextPage && "+"}</span>}</h2>
          {overview && <p>{t("browser.overviewSubtitle")}</p>}
        </div>
        {overview ? (
          <button className="text-button" onClick={onViewAll}>{t("browser.viewAll")} <Icon name="list" size={16}/></button>
        ) : (
          <div className="view-toggle">
            <button className={layout === "grid" ? "active" : ""} aria-pressed={layout === "grid"} aria-label={t("browser.cardView")} onClick={() => setLayout("grid")}><Icon name="grid" size={18}/></button>
            <button className={layout === "list" ? "active" : ""} aria-pressed={layout === "list"} aria-label={t("browser.listView")} onClick={() => setLayout("list")}><Icon name="list" size={18}/></button>
          </div>
        )}
      </div>

      <FiltersBar filters={filters} onChange={setFilters}/>

      {waiting ? <QueryState isPending={query.isPending} error={query.error} onRetry={() => void query.refetch()}/> : issues.length === 0 ? (
        <EmptyState icon={ofSupported ? "heart" : "pin"} title={emptyTitle} text={t("empty.defaultText")}>
          {filtering ? <button className="button secondary" onClick={() => setFilters(defaultFilters)}>{t("empty.clearFilters")}</button>
            : onReport && <button className="button secondary" onClick={onReport}>{t("heading.report")}</button>}
        </EmptyState>
      ) : layout === "list" && !overview ? <IssueTable issues={issues} onSelect={onSelect}/> : (
        <div className="issue-grid">
          {issues.map(issue => <IssueCard key={issue.id} issue={issue} supported={supported.includes(issue.id)} onSupport={onSupport && (() => onSupport(issue.id))} onSelect={() => onSelect(issue.id)}/>)}
        </div>
      )}
      {!overview && <LoadMore query={query}/>}
    </section>
  );
}
