"use client";

import { Icon } from "@/components/ui/icon";
import type { PublicSort } from "@/hooks/use-public-issues";
import { useI18n } from "@/i18n/provider";
import type { Area, Category } from "@/lib/api/types";
import { categories, publicStatuses, type PublicStatus } from "@/lib/issues";

export type IssueFilters = { search: string; status: PublicStatus | "all"; category: Category | "all"; area: string; sort: PublicSort };
export const defaultFilters: IssueFilters = { search: "", status: "all", category: "all", area: "all", sort: "newest" };
export const hasActiveFilters = (filters: IssueFilters) => Boolean(filters.search) || filters.status !== "all" || filters.category !== "all" || filters.area !== "all";

const sortOrders: PublicSort[] = ["newest", "most_upvoted", "severity"];

type Props = {
  filters: IssueFilters;
  onChange: (filters: IssueFilters) => void;
  /** Leaves out search and order, which mean nothing on a map. */
  compact?: boolean;
  /** The areas of the municipality being browsed. Without any, there is no area filter. */
  areas?: Area[];
  children?: React.ReactNode;
};

export function FiltersBar({ filters, onChange, compact = false, areas = [], children }: Props) {
  const { t, pick } = useI18n();
  const set = <K extends keyof IssueFilters>(key: K, value: IssueFilters[K]) => onChange({ ...filters, [key]: value });

  return (
    <div className="filters">
      {!compact && (
        <label className="search-field">
          <Icon name="search" size={18}/>
          <input aria-label={t("filters.searchLabel")} placeholder={t("filters.searchPlaceholder")} maxLength={100} value={filters.search} onChange={event => set("search", event.target.value)}/>
          {filters.search && <button type="button" aria-label={t("filters.clearSearch")} onClick={() => set("search", "")}><Icon name="close" size={15}/></button>}
        </label>
      )}
      <select aria-label={t("filters.byCategory")} value={filters.category} onChange={event => set("category", event.target.value as Category | "all")}>
        <option value="all">{t("filters.allCategories")}</option>
        {categories.map(item => <option key={item} value={item}>{t(`category.${item}`)}</option>)}
      </select>
      {areas.length > 0 && (
        <select aria-label={t("filters.byArea")} value={areas.some(area => area.id === filters.area) ? filters.area : "all"} onChange={event => set("area", event.target.value)}>
          <option value="all">{t("filters.allAreas")}</option>
          {areas.map(area => <option key={area.id} value={area.id}>{pick(area.name)}</option>)}
        </select>
      )}
      <select aria-label={t("filters.byStatus")} value={filters.status} onChange={event => set("status", event.target.value as PublicStatus | "all")}>
        <option value="all">{t("filters.allStatuses")}</option>
        {publicStatuses.map(item => <option key={item} value={item}>{t(`status.${item}`)}</option>)}
      </select>
      {!compact && (
        <select aria-label={t("filters.sortLabel")} value={filters.sort} onChange={event => set("sort", event.target.value as PublicSort)}>
          {sortOrders.map(item => <option key={item} value={item}>{t(`filters.sort.${item}`)}</option>)}
        </select>
      )}
      {children}
    </div>
  );
}
