"use client";

import { Icon } from "@/components/ui/icon";
import { useT } from "@/i18n/provider";
import { categories, statuses, type Category, type Status } from "@/lib/issues";
import type { IssueFilters, SortOrder } from "@/lib/filtering";

const sortOrders: SortOrder[] = ["recent", "supported", "priority"];

type Props = { filters: IssueFilters; onChange: (filters: IssueFilters) => void };

export function FiltersBar({ filters, onChange }: Props) {
  const t = useT();
  const set = <K extends keyof IssueFilters>(key: K, value: IssueFilters[K]) => onChange({ ...filters, [key]: value });

  return (
    <div className="filters">
      <label className="search-field">
        <Icon name="search" size={18}/>
        <input aria-label={t("filters.searchLabel")} placeholder={t("filters.searchPlaceholder")} value={filters.search} onChange={event => set("search", event.target.value)}/>
        {filters.search && <button aria-label={t("filters.clearSearch")} onClick={() => set("search", "")}><Icon name="close" size={15}/></button>}
      </label>
      <select aria-label={t("filters.byCategory")} value={filters.category} onChange={event => set("category", event.target.value as Category | "all")}>
        <option value="all">{t("filters.allCategories")}</option>
        {categories.map(item => <option key={item} value={item}>{t(`category.${item}`)}</option>)}
      </select>
      <select aria-label={t("filters.byStatus")} value={filters.status} onChange={event => set("status", event.target.value as Status | "all")}>
        <option value="all">{t("filters.allStatuses")}</option>
        {statuses.map(item => <option key={item} value={item}>{t(`status.${item}`)}</option>)}
      </select>
      <label className="sort-field">
        <span>{t("filters.sortBy")}</span>
        <select aria-label={t("filters.sortLabel")} value={filters.sort} onChange={event => set("sort", event.target.value as SortOrder)}>
          {sortOrders.map(item => <option key={item} value={item}>{t(`filters.sort.${item}`)}</option>)}
        </select>
      </label>
    </div>
  );
}
