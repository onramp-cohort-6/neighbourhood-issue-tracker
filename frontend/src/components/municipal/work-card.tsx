"use client";

import { Icon } from "@/components/ui/icon";
import { useI18n } from "@/i18n/provider";
import { categoryIcons, localizedText, statuses, type Issue, type Status } from "@/lib/issues";

type Props = {
  issue: Issue;
  dragging: boolean;
  /** "admin" can drag and move; "officer" gets an update button; others a read-only button. */
  mode: "admin" | "officer" | "viewer";
  onSelect: () => void;
  onMove: (status: Status) => void;
  onDragStart: (event: React.DragEvent) => void;
  onDragEnd: () => void;
};

export function WorkCard({ issue, dragging, mode, onSelect, onMove, onDragStart, onDragEnd }: Props) {
  const { t, locale } = useI18n();
  const { title, location } = localizedText(issue, locale);
  return (
    <article className={`work-card ${dragging ? "is-dragging" : ""}`} draggable={mode === "admin"} onDragStart={onDragStart} onDragEnd={onDragEnd}>
      <div className="work-card-meta"><span>{issue.id}</span><span className={`work-priority priority-${issue.priority}`}>{t("detail.priority", { priority: t(`priority.${issue.priority}`) })}</span></div>
      <button className="work-card-title" onClick={onSelect}>{title}<span className="sr-only"> — {t("work.openReport")}</span></button>
      <p className="work-location"><Icon name="pin" size={14}/>{location}</p>
      <div className="work-category"><Icon name={categoryIcons[issue.category]} size={15}/>{t(`category.${issue.category}`)}</div>
      <div className="work-assignment"><Icon name="people" size={16}/>{issue.team ? t(`team.${issue.team}`) : t("work.awaitingTeam")}</div>
      {mode === "admin" ? (
        <label className="work-move">{t("work.moveTo")}
          <select aria-label={t("work.statusFor", { id: issue.id })} value={issue.status} onChange={event => onMove(event.target.value as Status)}>
            {statuses.map(stage => <option key={stage} value={stage}>{t(`status.${stage}`)}</option>)}
          </select>
        </label>
      ) : <button className="button secondary" onClick={onSelect}>{t(mode === "officer" ? "work.updateWork" : "work.viewReport")}</button>}
    </article>
  );
}
