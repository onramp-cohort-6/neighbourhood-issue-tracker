"use client";

import { IssueArtwork } from "@/components/map/illustrations";
import { Icon } from "@/components/ui/icon";
import { Photo } from "@/components/ui/photo";
import { useI18n } from "@/i18n/provider";
import { categoryIcons, isSampleIssue, localizedText, type Issue } from "@/lib/issues";
import { StatusBadge } from "./status-badge";

type Props = { issue: Issue; supported: boolean; onSupport: () => void; onSelect: () => void };

export function IssueCard({ issue, supported, onSupport, onSelect }: Props) {
  const { t, locale, formatDate } = useI18n();
  const { title, location } = localizedText(issue, locale);
  return (
    <article className="issue-card">
      <button className="issue-image-button" onClick={onSelect} aria-label={t("issue.view", { title })}>
        {issue.image ? <Photo src={issue.image} alt={title}/> : <IssueArtwork category={issue.category} sample={isSampleIssue(issue)}/>}
        <StatusBadge status={issue.status}/>
      </button>
      <div className="issue-card-body">
        <span className="issue-category"><Icon name={categoryIcons[issue.category]} size={15}/>{t(`category.${issue.category}`)}</span>
        <button className="issue-title" onClick={onSelect}>{title}</button>
        <p className="issue-location"><Icon name="pin" size={14}/>{location}</p>
        <div className="issue-card-footer">
          <button className={`support-button ${supported ? "supported" : ""}`} aria-label={t(supported ? "issue.removeSupport" : "issue.supportAction", { title })} aria-pressed={supported} onClick={onSupport}>
            <Icon name={supported ? "check" : "vote"} size={17}/><strong>{issue.votes}</strong><span>{t(supported ? "issue.supported" : "issue.support")}</span>
          </button>
          <span className="issue-date">{formatDate(issue.date)}</span>
        </div>
      </div>
    </article>
  );
}
