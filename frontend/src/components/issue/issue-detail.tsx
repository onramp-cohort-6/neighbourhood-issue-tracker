"use client";

import { useState } from "react";
import { IssueArtwork } from "@/components/map/illustrations";
import { StatusBadge } from "@/components/resident/status-badge";
import { Dialog } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { Photo } from "@/components/ui/photo";
import { QueryState } from "@/components/ui/query-state";
import { usePublicAreas } from "@/hooks/use-areas";
import { useMunicipalities } from "@/hooks/use-municipalities";
import { useIssue } from "@/hooks/use-public-issues";
import { useI18n } from "@/i18n/provider";
import { mediaUrl } from "@/lib/api/client";
import { categoryIcons, supportersOf } from "@/lib/issues";
import { FollowBox, StillThere } from "./follow-box";

/** Without `onSupport` the issue is only shown: for staff who look at the public side. */
type Props = { issueId: string; supported: boolean; onSupport?: () => void; onClose: () => void };

/** What everyone may see of an issue. The resident's photo and description are not public. */
export function IssueDetail({ issueId, supported, onSupport, onClose }: Props) {
  const { t, pick, formatDateTime, formatNumber } = useI18n();
  const { nameOf } = useMunicipalities();
  const query = useIssue(issueId);
  const issue = query.data;
  const areaName = pick(usePublicAreas(issue?.areaId ? issue.municipalityId : "").data?.items.find(area => area.id === issue?.areaId)?.name);
  // Answering makes the issue no longer due; the thank-you stays until the dialog closes.
  const [asked, setAsked] = useState(false);
  if (issue?.stillThere.due && !asked) setAsked(true);

  return (
    <Dialog title={issue ? t("detail.title", { id: issue.refCode }) : t("detail.loading")} onClose={onClose} wide>
      <div className="dialog-body issue-detail">
        {!issue ? <QueryState isPending={query.isPending} error={query.error} onRetry={() => void query.refetch()}/> : (
          <>
            <div className="detail-image"><IssueArtwork category={issue.category}/><StatusBadge status={issue.status}/></div>
            <div className="detail-category"><Icon name={categoryIcons[issue.category]} size={17}/>{t(`category.${issue.category}`)}<span>{t("detail.priority", { priority: t(`severity.${issue.severity}`) })}</span></div>
            <h2>{pick(issue.title)}</h2>
            <p className="issue-location"><Icon name="pin" size={16}/>{[areaName, nameOf(issue.municipalityId)].filter(Boolean).join(" · ")}</p>
            <div className="detail-actions">
              <button className={`button ${supported ? "supported" : "secondary"}`} disabled={!onSupport || (issue.status === "resolved" && !supported)} onClick={onSupport}>
                <Icon name={supported ? "check" : "vote"} size={19}/>{formatNumber(supportersOf(issue))} · {t(supported ? "issue.supported" : "detail.supportThis")}
              </button>
            </div>

            {onSupport && issue.status !== "resolved" && asked && <StillThere issue={issue}/>}

            <h3 className="timeline-heading">{t("detail.timeline")}</h3>
            <div className="timeline">
              {issue.timeline.map((step, index) => (
                <div className="timeline-item" key={`${index}-${step.at}`}>
                  <span><Icon name={step.status === "resolved" ? "check" : "circle"} size={15}/></span>
                  <div><p>{t(`timeline.${step.status}`)}</p><small>{formatDateTime(step.at)}</small></div>
                </div>
              ))}
            </div>

            {issue.status === "resolved" && issue.resolutionPhotos.length > 0 && (
              <div className="resolution-box">
                <h3><Icon name="circle"/>{t("detail.resolutionTitle")}</h3>
                {issue.resolutionPhotos.map(photo => <Photo key={photo.url} src={mediaUrl(photo.url)} alt={t("detail.afterAlt")}/>)}
              </div>
            )}
            {onSupport && issue.status !== "resolved" && <FollowBox issueId={issue.id}/>}
            <div className="detail-privacy"><Icon name="shield" size={15}/>{t("detail.privacy")}</div>
          </>
        )}
      </div>
    </Dialog>
  );
}
