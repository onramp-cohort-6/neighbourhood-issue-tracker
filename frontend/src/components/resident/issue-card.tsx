"use client";

import { IssueArtwork } from "@/components/map/illustrations";
import { Icon } from "@/components/ui/icon";
import { useI18n } from "@/i18n/provider";
import type { PublicIssue } from "@/lib/api/types";
import { categoryIcons, supportersOf } from "@/lib/issues";
import { StatusBadge } from "./status-badge";

/** Without `onSupport` the number of supporters is shown, but nobody can add to it. */
type Props = { issue: PublicIssue; supported: boolean; onSupport?: () => void; onSelect: () => void };

export function IssueCard({ issue, supported, onSupport, onSelect }: Props) {
  const { t, pick, formatDate, formatNumber } = useI18n();
  const title = pick(issue.title);
  const open = issue.status !== "resolved";
  return (
    <article className="issue-card">
      <button type="button" className="issue-card-media" onClick={onSelect} aria-label={t("issue.view", { title })}><IssueArtwork category={issue.category}/></button>
      <div className="issue-card-body">
        <StatusBadge status={issue.status}/>
        <button type="button" className="issue-title" onClick={onSelect}>{title}</button>
        <ul className="issue-meta">
          <li><Icon name={categoryIcons[issue.category]} size={15}/>{t(`category.${issue.category}`)}</li>
          <li><Icon name="calendar" size={15}/><time dateTime={issue.reportedAt}>{formatDate(issue.reportedAt)}</time><span dir="ltr">· {issue.refCode}</span></li>
          <li><Icon name="people" size={15}/>{t("issue.supporters", { count: formatNumber(supportersOf(issue)) })}</li>
        </ul>
        <button type="button" className={`button block ${supported ? "supported" : "primary"}`} aria-label={t(supported ? "issue.removeSupport" : "issue.supportAction", { title })} aria-pressed={supported} disabled={!onSupport || (!open && !supported)} onClick={onSupport}>
          {supported && <Icon name="check" size={17}/>}{t(supported ? "issue.supported" : "issue.support")}{!supported && <Icon name="heart" size={17}/>}
        </button>
      </div>
    </article>
  );
}
