"use client";

import { EmptyState } from "@/components/ui/empty-state";
import { useI18n } from "@/i18n/provider";
import { localizedText, type Issue } from "@/lib/issues";
import { StatusBadge } from "./status-badge";

type Props = { issues: Issue[]; onSelect: (issue: Issue) => void };

export function IssueTable({ issues, onSelect }: Props) {
  const { t, locale, formatDate } = useI18n();
  return (
    <div className="panel issue-table-panel">
      <div className="table-scroll">
        <table>
          <thead><tr>{(["issue", "category", "status", "support", "reported"] as const).map(column => <th key={column}>{t(`table.${column}`)}</th>)}</tr></thead>
          <tbody>
            {issues.map(issue => {
              const { title, location } = localizedText(issue, locale);
              return (
                <tr key={issue.id}>
                  <td><button onClick={() => onSelect(issue)}><strong>{title}</strong><small>{issue.id} · {location}</small></button></td>
                  <td>{t(`category.${issue.category}`)}</td>
                  <td><StatusBadge status={issue.status}/></td>
                  <td>{issue.votes}</td>
                  <td>{formatDate(issue.date)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {issues.length === 0 && <EmptyState icon="list" title={t("table.emptyTitle")} text={t("table.emptyText")}/>}
    </div>
  );
}
