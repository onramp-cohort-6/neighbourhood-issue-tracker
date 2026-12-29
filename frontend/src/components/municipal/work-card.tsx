"use client";

import { Icon } from "@/components/ui/icon";
import { StatusBadge } from "@/components/resident/status-badge";
import { useI18n } from "@/i18n/provider";
import type { StaffIssue, Status } from "@/lib/api/types";
import { categoryIcons, supportersOf } from "@/lib/issues";

type Props = {
  issue: StaffIssue;
  teamName: string;
  dragging: boolean;
  /** Managers drag and move cards, officers get an update button, viewers only open them. */
  mode: "manager" | "officer" | "viewer";
  /** Statuses the card can move to from here. */
  moves: Status[];
  busy: boolean;
  onSelect: () => void;
  onMove: (status: Status) => void;
  onDragStart: (event: React.DragEvent) => void;
  onDragEnd: () => void;
};

export function WorkCard({ issue, teamName, dragging, mode, moves, busy, onSelect, onMove, onDragStart, onDragEnd }: Props) {
  const { t, pick, formatNumber, formatDate } = useI18n();
  return (
    <article className={`work-card ${dragging ? "is-dragging" : ""}`} draggable={mode === "manager" && !busy} onDragStart={onDragStart} onDragEnd={onDragEnd}>
      <div className="work-card-meta"><span dir="ltr">{issue.refCode}</span><span className={`work-priority priority-${issue.severity}`}>{t("detail.priority", { priority: t(`severity.${issue.severity}`) })}</span></div>
      <button className="work-card-title" onClick={onSelect}>{pick(issue.title)}<span className="sr-only"> — {t("work.openReport")}</span></button>
      {issue.needsReview && <p className="work-flag"><Icon name="help" size={14}/>{t("work.needsReview")}</p>}
      <p className="work-location"><Icon name="people" size={14}/>{t("report.review.supporters", { count: formatNumber(supportersOf(issue)) })} · {formatDate(issue.reportedAt)}</p>
      <div className="work-category"><Icon name={categoryIcons[issue.category]} size={15}/>{t(`category.${issue.category}`)}</div>
      <div className="work-assignment"><Icon name="building" size={16}/>{teamName}{issue.status === "acknowledged" && <StatusBadge status={issue.status}/>}</div>
      {mode === "manager" ? (
        <label className="work-move">{t("work.moveTo")}
          <select aria-label={t("work.statusFor", { id: issue.refCode })} value={issue.status} disabled={busy || moves.length === 0} onChange={event => onMove(event.target.value as Status)}>
            {[issue.status, ...moves].map(status => <option key={status} value={status}>{t(`status.${status}`)}</option>)}
          </select>
        </label>
      ) : <button className="button secondary" onClick={onSelect}>{t(mode === "officer" ? "work.updateWork" : "work.viewReport")}</button>}
    </article>
  );
}
