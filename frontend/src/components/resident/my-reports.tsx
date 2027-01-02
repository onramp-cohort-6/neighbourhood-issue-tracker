"use client";

import { EmptyState } from "@/components/ui/empty-state";
import { LoadMore } from "@/components/ui/load-more";
import { QueryState } from "@/components/ui/query-state";
import { useMunicipalities } from "@/hooks/use-municipalities";
import { useMyReports } from "@/hooks/use-public-issues";
import { useI18n } from "@/i18n/provider";
import type { MyReport } from "@/lib/api/types";
import { awaitsCheck } from "@/lib/held-back";
import { StatusBadge } from "./status-badge";

/** These issues left the public site, so there is no page to open for them. */
const notPublic = ["rejected", "duplicate", "cant_fix"];
/** A report that is held back is being checked by staff and has no public page yet either. */
const hasPage = (report: MyReport) => Boolean(report.issueId) && !report.heldBack && !notPublic.includes(report.issueStatus ?? "");

export function MyReports({ onSelect, onReport }: { onSelect: (issueId: string) => void; onReport: () => void }) {
  const { t, pick, formatDate } = useI18n();
  const { nameOf } = useMunicipalities();
  const query = useMyReports();
  const reports = query.data?.pages.flatMap(page => page.items) ?? [];

  if (reports.length === 0 && !query.isLoading && !query.error) {
    return (
      <EmptyState icon="pin" title={t("empty.mineTitle")} text={t("empty.mineText")}>
        <button className="button secondary" onClick={onReport}>{t("heading.report")}</button>
      </EmptyState>
    );
  }
  return (
    <section className="issues-section">
      <QueryState isPending={query.isLoading} error={query.error} onRetry={() => void query.refetch()}/>
      {reports.length > 0 && (
        <div className="panel issue-table-panel">
          <div className="table-scroll">
            <table>
              <thead><tr>{(["issue", "municipality", "status", "reported"] as const).map(column => <th key={column}>{t(`table.${column}`)}</th>)}</tr></thead>
              <tbody>
                {reports.map(report => {
                  const title = pick(report.title) || t(report.status === "unassigned" ? "mine.unassigned" : "mine.processing");
                  const { issueId } = report;
                  const text = <><strong>{title}</strong><small dir="ltr">{report.refCode}</small></>;
                  return (
                    <tr key={report.reportId}>
                      <td>{issueId && hasPage(report) ? <button onClick={() => onSelect(issueId)}>{text}</button> : <span className="table-text">{text}</span>}</td>
                      <td>{nameOf(report.municipalityId) || "—"}</td>
                      <td>{awaitsCheck({ heldBack: report.heldBack, status: report.issueStatus ?? "reported" }) ? <span className="chip warn">{t("mine.heldBack")}</span> : <StatusBadge status={report.issueStatus ?? "reported"}/>}</td>
                      <td>{formatDate(report.submittedAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <LoadMore query={query}/>
    </section>
  );
}
