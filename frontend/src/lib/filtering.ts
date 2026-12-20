import { localizedText, priorityRank, type Category, type Issue, type Status } from "./issues";
import type { Locale } from "@/i18n/config";

export type SortOrder = "recent" | "supported" | "priority";
export type IssueFilters = { search: string; status: Status | "all"; category: Category | "all"; sort: SortOrder };

export const defaultFilters: IssueFilters = { search: "", status: "all", category: "all", sort: "recent" };
export const hasActiveFilters = (filters: IssueFilters) => Boolean(filters.search) || filters.status !== "all" || filters.category !== "all";

export function matchesSearch(issue: Issue, query: string, locale: Locale) {
  const { title, location } = localizedText(issue, locale);
  return `${title} ${location} ${issue.id}`.toLowerCase().includes(query.toLowerCase());
}

export function filterIssues(issues: Issue[], filters: IssueFilters, locale: Locale): Issue[] {
  const compare: Record<SortOrder, (a: Issue, b: Issue) => number> = {
    supported: (a, b) => b.votes - a.votes,
    priority: (a, b) => priorityRank(a.priority) - priorityRank(b.priority),
    recent: (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
  };
  return issues
    .filter(issue =>
      (filters.status === "all" || issue.status === filters.status) &&
      (filters.category === "all" || issue.category === filters.category) &&
      matchesSearch(issue, filters.search, locale))
    .sort(compare[filters.sort]);
}
