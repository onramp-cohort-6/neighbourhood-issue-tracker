"use client";

import { Icon } from "@/components/ui/icon";
import type { PublicSort } from "@/hooks/use-public-issues";
import { useT } from "@/i18n/provider";
import type { Category } from "@/lib/api/types";
import { categories, publicStatuses, type PublicStatus } from "@/lib/issues";

export type IssueFilters = { search: string; status: PublicStatus | "all"; category: Category | "all"; sort: PublicSort };
export const defaultFilters: IssueFilters = { search: "", status: "all", category: "all", sort: "newest" };
export const hasActiveFilters = (filters: IssueFilters) => Boolean(filters.search) || filters.status !== "all" || filters.category !== "all";

const sortOrders: PublicSort[] = ["newest", "most_upvoted", "severity"];

/** `compact` leaves out search and order, which mean nothing on a map. */
type Props = { filters: IssueFilters; onChange: (filters: IssueFilters) => void; compact?: boolean };

export function FiltersBar({ filters, onChange, compact = false }: Props) {
  const t = useT();
  const set = <K extends keyof IssueFilters>(key: K, value: IssueFilters[K]) => onChange({ ...filters, [key]: value });

  return (
    <div className="filters">
      {!compact && (
        <label className="search-field">
          <Icon name="search" size={18}/>
          <input aria-label={t("filters.searchLabel")} placeholder={t("filters.searchPlaceholder")} maxLength={100} value={filters.search} onChange={event => set("search", event.target.value)}/>
          {filters.search && <button aria-label={t("filters.clearSearch")} onClick={() => set("search", "")}><Icon name="close" size={15}/></button>}
        </label>
      )}
      <select aria-label={t("filters.byCategory")} value={filters.category} onChange={event => set("category", event.target.value as Category | "all")}>
        <option value="all">{t("filters.allCategories")}</option>
        {categories.map(item => <option key={item} value={item}>{t(`category.${item}`)}</option>)}
      </select>
      <select aria-label={t("filters.byStatus")} value={filters.status} onChange={event => set("status", event.target.value as PublicStatus | "all")}>
        <option value="all">{t("filters.allStatuses")}</option>
        {publicStatuses.map(item => <option key={item} value={item}>{t(`status.${item}`)}</option>)}
      </select>
      {!compact && (
        <label className="sort-field">
          <span>{t("filters.sortBy")}</span>
          <select aria-label={t("filters.sortLabel")} value={filters.sort} onChange={event => set("sort", event.target.value as PublicSort)}>
            {sortOrders.map(item => <option key={item} value={item}>{t(`filters.sort.${item}`)}</option>)}
          </select>
        </label>
      )}
    </div>
  );
}
