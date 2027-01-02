"use client";

import { useState } from "react";
import { IssueArtwork } from "@/components/map/illustrations";
import { StatusBadge } from "@/components/resident/status-badge";
import { Dialog } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { Photo } from "@/components/ui/photo";
import { QueryState } from "@/components/ui/query-state";
import { useStaffIssue } from "@/hooks/use-staff-issues";
import type { DictionaryKey } from "@/i18n/dictionaries";
import { useI18n } from "@/i18n/provider";
import { mediaUrl } from "@/lib/api/client";
import type { StaffIssueDetail, StaffRole } from "@/lib/api/types";
import { formatCoords } from "@/lib/geo";
import { awaitsCheck } from "@/lib/held-back";
import { categoryIcons, supportersOf } from "@/lib/issues";
import { StaffReview } from "./staff-review";

type Props = { issueId: string; role: StaffRole; municipalityId: string; onClose: () => void; onToast: (message: string) => void };

/** Everything the municipality may see of an issue, and the actions of the person's role. */
export function StaffIssue({ issueId, role, municipalityId, onClose, onToast }: Props) {
  const { t, pick, locale, formatNumber } = useI18n();
  const query = useStaffIssue(issueId);
  const issue = query.data;
  // The title is not always shown in the reader's language: this is the order `pick` falls back in.
  const titleLanguage = !issue ? undefined : issue.title[locale] ? locale : issue.title.en ? "en" : Object.keys(issue.title).find(language => issue.title[language]);

  return (
    <Dialog title={issue ? t("detail.title", { id: issue.refCode }) : t("detail.loading")} onClose={onClose} side>
      <div className="dialog-body issue-detail">
        {!issue ? <QueryState isPending={query.isPending} error={query.error} onRetry={() => void query.refetch()}/> : (
          <>
            <Photos issue={issue}/>
            <div className="detail-category"><Icon name={categoryIcons[issue.category]} size={17}/>{t(`category.${issue.category}`)}<span>{t("detail.priority", { priority: t(`severity.${issue.severity}`) })}</span></div>
            <h2>{pick(issue.title)}</h2>
            {titleLanguage && issue.machineTranslated.title.includes(titleLanguage) && <p className="ai-note"><Icon name="spark" size={14}/>{t("review.aiWritten")}</p>}
            <p className="issue-location"><Icon name="pin" size={16}/>
              <a href={`https://www.openstreetmap.org/?mlat=${issue.location.lat}&mlon=${issue.location.lng}#map=18/${issue.location.lat}/${issue.location.lng}`} target="_blank" rel="noreferrer" dir="ltr">{formatCoords(issue.location)}</a>
              {" · "}{t("report.review.supporters", { count: formatNumber(supportersOf(issue)) })}
            </p>
            <p className="detail-description">{pick(issue.description) || t("detail.noDescription")}</p>
            {issue.hazards.length > 0 && <p className="hazards">{issue.hazards.map(hazard => <span key={hazard} className="category-tag">{t(`hazard.${hazard}` as DictionaryKey)}</span>)}</p>}
            <details className="priority-reasons">
              <summary>{t("priority.score", { score: formatNumber(issue.priorityScore) })}</summary>
              <ul>{issue.priorityReasons.map(reason => <li key={reason.code}><span>{t(`priority.reasons.${reason.code}`)}</span><strong>+{formatNumber(reason.points)}</strong></li>)}</ul>
            </details>
            {issue.stillThere.yes + issue.stillThere.no > 0 && <p className="muted">{t("stillThere.staff", { yes: formatNumber(issue.stillThere.yes), no: formatNumber(issue.stillThere.no) })}</p>}
            {issue.needsReview && <div className="notice warning"><Icon name="help"/><p>{t("review.needsReview")}</p></div>}
            {awaitsCheck(issue) && <div className="notice warning"><Icon name="lock"/><p>{t("review.heldBack")}</p></div>}
            {issue.resolutionCheck && issue.resolutionCheck.verdict !== "resolved" && <div className="notice warning"><Icon name="help"/><p>{t(`resolutionCheck.${issue.resolutionCheck.verdict}`)}</p></div>}

            <History issue={issue}/>
            {role !== "viewer" && <StaffReview key={issue.id} issue={issue} manager={role === "municipality_manager"} municipalityId={municipalityId} onClose={onClose} onToast={onToast}/>}
          </>
        )}
      </div>
    </Dialog>
  );
}

function Photos({ issue }: { issue: StaffIssueDetail }) {
  const { t } = useI18n();
  const [missing, setMissing] = useState(false);
  const before = issue.media.filter(item => item.kind === "report");
  const after = issue.media.filter(item => item.kind === "resolution");
  return (
    <>
      <div className="detail-image">
        {before[0] && !missing ? <a href={mediaUrl(before[0].url)} target="_blank" rel="noreferrer"><Photo src={mediaUrl(before[0].url)} alt={t("detail.reportPhoto")} onError={() => setMissing(true)}/></a> : <IssueArtwork category={issue.category}/>}
        <StatusBadge status={issue.status}/>
      </div>
      {before.length > 1 && <PhotoRow items={before.slice(1)} alt={t("detail.reportPhoto")}/>}
      {after.length > 0 && <div className="resolution-box"><h3><Icon name="circle"/>{t("detail.resolutionTitle")}</h3><PhotoRow items={after} alt={t("detail.afterAlt")}/></div>}
    </>
  );
}

function PhotoRow({ items, alt }: { items: StaffIssueDetail["media"]; alt: string }) {
  return (
    <ul className="photo-list">
      {items.map(item => <li key={item.id}><a href={mediaUrl(item.url)} target="_blank" rel="noreferrer"><Photo src={mediaUrl(item.thumbnailUrl)} alt={alt}/></a></li>)}
    </ul>
  );
}

function History({ issue }: { issue: StaffIssueDetail }) {
  const { t, formatDateTime } = useI18n();
  return (
    <>
      <h3 className="timeline-heading">{t("detail.timeline")}</h3>
      <div className="timeline">
        {issue.history.map(entry => (
          <div className="timeline-item" key={entry.id}>
            <span><Icon name={entry.toStatus === "resolved" ? "check" : "circle"} size={15}/></span>
            <div>
              <p>{entry.type === "status_changed" && entry.toStatus ? t("history.status_changed", { status: t(`status.${entry.toStatus}`) }) : t(entry.type === "status_changed" ? "history.classified" : `history.${entry.type}`)}{entry.reason && ` ${t(`reason.${entry.reason}`)}`}</p>
              {entry.note && <p className="staff-note">{entry.note}</p>}
              <small>{t(`actor.${entry.actorType}`)} · {formatDateTime(entry.at)}</small>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
