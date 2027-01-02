"use client";

import { Icon } from "@/components/ui/icon";
import { StatusBadge } from "@/components/resident/status-badge";
import { useI18n } from "@/i18n/provider";
import type { StaffIssue, Status } from "@/lib/api/types";
import { awaitsCheck } from "@/lib/held-back";
import { categoryIcons, supportersOf } from "@/lib/issues";

type Props = {
  issue: StaffIssue;
  teamName: string;
  /** Empty when the issue is outside every area the municipality drew. */
  areaName: string;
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

export function WorkCard({ issue, teamName, areaName, dragging, mode, moves, busy, onSelect, onMove, onDragStart, onDragEnd }: Props) {
  const { t, pick, formatNumber, formatDate } = useI18n();
  return (
    <article className={`work-card ${dragging ? "is-dragging" : ""}`} draggable={mode === "manager" && !busy} onDragStart={onDragStart} onDragEnd={onDragEnd}>
      <div className="work-card-meta">
        <span dir="ltr">{issue.refCode}</span>
        {issue.needsReview && <span className="chip warn"><Icon name="help" size={13}/>{t("work.needsReview")}</span>}
        {awaitsCheck(issue) && <span className="chip"><Icon name="lock" size={13}/>{t("work.heldBack")}</span>}
        {issue.status === "acknowledged" && <StatusBadge status={issue.status}/>}
      </div>
      <button type="button" className="work-card-title" onClick={onSelect}>{pick(issue.title)}<span className="sr-only"> — {t("work.openReport")}</span></button>
      <p className="work-line"><Icon name={categoryIcons[issue.category]} size={15}/>{t(`category.${issue.category}`)} · {formatDate(issue.reportedAt)}</p>
      <p className="work-line"><Icon name="building" size={15}/>{teamName}</p>
      {areaName && <p className="work-line"><Icon name="pin" size={15}/>{areaName}</p>}
      <div className="work-card-foot">
        <span className={`chip ${issue.severity === "critical" || issue.severity === "high" ? "danger" : issue.severity === "medium" ? "warn" : "ok"}`}>{t(`severity.${issue.severity}`)}</span>
        <span className="work-line"><Icon name="people" size={15}/>{formatNumber(supportersOf(issue))}</span>
      </div>
      {mode === "manager" ? (
        <label className="work-move">{t("work.moveTo")}
          <select aria-label={t("work.statusFor", { id: issue.refCode })} value={issue.status} disabled={busy || moves.length === 0} onChange={event => onMove(event.target.value as Status)}>
            {[issue.status, ...moves].map(status => <option key={status} value={status}>{t(`status.${status}`)}</option>)}
          </select>
        </label>
      ) : <button type="button" className="button secondary compact block" onClick={onSelect}>{t(mode === "officer" ? "work.updateWork" : "work.viewReport")}</button>}
    </article>
  );
}
