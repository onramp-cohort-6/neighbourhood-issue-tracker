"use client";

import { useI18n } from "@/i18n/provider";
import type { PublicIssue } from "@/lib/api/types";
import { supportersOf } from "@/lib/issues";
import { StatusBadge } from "./status-badge";

type Props = { issues: PublicIssue[]; onSelect: (issueId: string) => void };

export function IssueTable({ issues, onSelect }: Props) {
  const { t, pick, formatDate, formatNumber } = useI18n();
  return (
    <div className="panel issue-table-panel">
      <div className="table-scroll">
        <table>
          <thead><tr>{(["issue", "category", "status", "support", "reported"] as const).map(column => <th key={column}>{t(`table.${column}`)}</th>)}</tr></thead>
          <tbody>
            {issues.map(issue => (
              <tr key={issue.id}>
                <td><button onClick={() => onSelect(issue.id)}><strong>{pick(issue.title)}</strong><small dir="ltr">{issue.refCode}</small></button></td>
                <td>{t(`category.${issue.category}`)}</td>
                <td><StatusBadge status={issue.status}/></td>
                <td>{formatNumber(supportersOf(issue))}</td>
                <td>{formatDate(issue.reportedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
