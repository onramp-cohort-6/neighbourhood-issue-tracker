"use client";

import { IssueArtwork } from "@/components/map/illustrations";
import { StatusBadge } from "@/components/resident/status-badge";
import { Dialog } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { Photo } from "@/components/ui/photo";
import { useI18n } from "@/i18n/provider";
import { categoryIcons, isSampleIssue, localizedText, type Issue } from "@/lib/issues";
import { updateText } from "@/lib/updates";
import { StaffReview } from "./staff-review";

type Props = {
  issue: Issue;
  issues: Issue[];
  supported: boolean;
  canManage: boolean;
  canRoute: boolean;
  onSupport: () => void;
  onClose: () => void;
  onUpdate: (issue: Issue) => void;
  onSubscribe: () => void;
  onMerge: (targetId: string) => void;
};

export function IssueDetail({ issue, issues, supported, canManage, canRoute, onSupport, onClose, onUpdate, onSubscribe, onMerge }: Props) {
  const { t, locale, formatDateTime } = useI18n();
  const { title, description, location } = localizedText(issue, locale);
  const resolved = issue.status === "resolved";

  return (
    <Dialog title={t("detail.title", { id: issue.id })} onClose={onClose} wide>
      <div className="dialog-body issue-detail">
        <div className="detail-image">
          {issue.image ? <Photo src={issue.image} alt={title}/> : <IssueArtwork category={issue.category} sample={isSampleIssue(issue)}/>}
          <StatusBadge status={issue.status}/>
        </div>
        <div className="detail-category"><Icon name={categoryIcons[issue.category]} size={17}/>{t(`category.${issue.category}`)}<span>{t("detail.priority", { priority: t(`priority.${issue.priority}`) })}</span></div>
        <h2>{title}</h2>
        <p className="issue-location"><Icon name="pin" size={16}/>{location} · {t(`municipality.${issue.municipality}`)}</p>
        <p className="detail-description">{description || t("detail.noDescription")}</p>
        <div className="detail-actions">
          <button className={`button ${supported ? "supported" : "secondary"}`} onClick={onSupport}>
            <Icon name={supported ? "check" : "vote"} size={19}/>{issue.votes} · {t(supported ? "issue.supported" : "detail.supportThis")}
          </button>
          <button className="button secondary" onClick={onSubscribe}><Icon name="bell" size={17}/>{t("detail.getUpdates")}</button>
        </div>

        <h3 className="timeline-heading">{t("detail.timeline")}</h3>
        <div className="timeline">
          {issue.updates.map((update, index) => (
            <div className="timeline-item" key={`${index}-${update.at}`}>
              <span><Icon name={index === issue.updates.length - 1 && resolved ? "check" : "circle"} size={15}/></span>
              <div><p>{updateText(update.message, t)}</p><small>{formatDateTime(update.at)}</small></div>
            </div>
          ))}
        </div>

        {resolved && (
          <div className="resolution-box">
            <h3><Icon name="circle"/>{t("detail.resolutionTitle")}</h3>
            {issue.afterImage ? <Photo src={issue.afterImage} alt={t("detail.afterAlt")}/> : (
              <>
                <IssueArtwork category="spaces" resolved/>
                <p className="small muted">{t("detail.demoResolution")}</p>
              </>
            )}
            <p>{t(issue.afterImage ? "detail.afterUploaded" : "detail.afterPending")}</p>
          </div>
        )}

        {canManage && <StaffReview issue={issue} issues={issues} canRoute={canRoute} onUpdate={onUpdate} onMerge={onMerge}/>}
        <div className="detail-privacy"><Icon name="shield" size={15}/>{t("detail.privacy")}</div>
      </div>
    </Dialog>
  );
}
