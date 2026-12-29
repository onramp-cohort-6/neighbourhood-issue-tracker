"use client";

import { IssueArtwork } from "@/components/map/illustrations";
import { Icon } from "@/components/ui/icon";
import { useMunicipalities } from "@/hooks/use-municipalities";
import { useI18n } from "@/i18n/provider";
import type { PublicIssue } from "@/lib/api/types";
import { categoryIcons, supportersOf } from "@/lib/issues";
import { StatusBadge } from "./status-badge";

/** Without `onSupport` the number of supporters is shown, but nobody can add to it. */
type Props = { issue: PublicIssue; supported: boolean; onSupport?: () => void; onSelect: () => void };

export function IssueCard({ issue, supported, onSupport, onSelect }: Props) {
  const { t, pick, formatDate, formatNumber } = useI18n();
  const { nameOf } = useMunicipalities();
  const title = pick(issue.title);
  const open = issue.status !== "resolved";
  return (
    <article className="issue-card">
      <button className="issue-image-button" onClick={onSelect} aria-label={t("issue.view", { title })}>
        <IssueArtwork category={issue.category}/>
        <StatusBadge status={issue.status}/>
      </button>
      <div className="issue-card-body">
        <span className="issue-category"><Icon name={categoryIcons[issue.category]} size={15}/>{t(`category.${issue.category}`)}</span>
        <button className="issue-title" onClick={onSelect}>{title}</button>
        <p className="issue-location"><Icon name="pin" size={14}/>{nameOf(issue.municipalityId)} · <span dir="ltr">{issue.refCode}</span></p>
        <div className="issue-card-footer">
          <button className={`support-button ${supported ? "supported" : ""}`} aria-label={t(supported ? "issue.removeSupport" : "issue.supportAction", { title })} aria-pressed={supported} disabled={!onSupport || (!open && !supported)} onClick={onSupport}>
            <Icon name={supported ? "check" : "vote"} size={17}/><strong>{formatNumber(supportersOf(issue))}</strong><span>{t(supported ? "issue.supported" : "issue.support")}</span>
          </button>
          <span className="issue-date">{formatDate(issue.reportedAt)}</span>
        </div>
      </div>
    </article>
  );
}
