"use client";

import { Icon } from "@/components/ui/icon";
import { Photo } from "@/components/ui/photo";
import { useI18n } from "@/i18n/provider";
import { localizedText, type Issue } from "@/lib/issues";
import type { ReportDetails } from "./details-step";

type Props = {
  photo: string;
  details: ReportDetails;
  similar: Issue[];
  duplicateChecked: boolean;
  onDuplicateChecked: (checked: boolean) => void;
  onSupport: (id: string) => void;
};

export function ReviewStep({ photo, details, similar, duplicateChecked, onDuplicateChecked, onSupport }: Props) {
  const { t, tr, locale } = useI18n();
  const cityName = t(`municipality.${details.city}`);
  return (
    <>
      <div className="report-preview">
        {photo && <Photo src={photo} alt={t("report.review.photoAlt")}/>}
        <div>
          <span className="eyebrow">{t("report.review.yourReport")}</span>
          <h3>{details.title}</h3>
          <p>{details.location}, {cityName}</p>
          <span className="category-tag">{t(`category.${details.category}`)}</span>
          {details.pin && <p className="small"><span className="category-tag">{t("report.review.pinned")}</span></p>}
        </div>
      </div>
      {details.description && <p className="muted">{details.description}</p>}
      {similar.length > 0 && (
        <div className="similar-box">
          <h3><Icon name="people"/>{t("report.review.similarTitle")}</h3>
          <p>{t("report.review.similarText")}</p>
          {similar.map(issue => (
            <div className="similar-item" key={issue.id}>
              <div><strong>{localizedText(issue, locale).title}</strong><small>{localizedText(issue, locale).location} · {t("report.review.supporters", { count: issue.votes })}</small></div>
              <button className="button secondary compact" onClick={() => onSupport(issue.id)}>{t("report.review.supportInstead")}</button>
            </div>
          ))}
          <label className="checkbox-row"><input type="checkbox" checked={duplicateChecked} onChange={event => onDuplicateChecked(event.target.checked)}/>{t("report.review.differentIssue")}</label>
        </div>
      )}
      <div className="info-note"><Icon name="building"/><p>{tr("report.review.destination", { city: <strong key="c">{cityName}</strong> })}</p></div>
    </>
  );
}
