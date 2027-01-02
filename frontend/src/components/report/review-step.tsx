"use client";

import { Icon } from "@/components/ui/icon";
import { Photo } from "@/components/ui/photo";
import { useI18n } from "@/i18n/provider";
import type { ChosenPhoto } from "@/hooks/use-photos";
import type { Category, NearbyIssue } from "@/lib/api/types";
import { formatCoords, type LatLng } from "@/lib/geo";
import { categories, supportersOf } from "@/lib/issues";

type Props = {
  photos: ChosenPhoto[];
  description: string;
  pin: LatLng;
  coverage: string;
  similar: NearbyIssue[];
  /** The resident's category, empty while they leave it to the municipality. */
  category: Category | "";
  onCategory: (category: Category | "") => void;
  /** The team that would handle it, when the API can tell. */
  team: string;
  duplicateChecked: boolean;
  onDuplicateChecked: (checked: boolean) => void;
  onSupport: (issueId: string) => void;
};

export function ReviewStep({ photos, description, pin, coverage, similar, category, onCategory, team, duplicateChecked, onDuplicateChecked, onSupport }: Props) {
  const { t, pick, formatNumber } = useI18n();
  return (
    <>
      <div className="report-preview">
        {photos[0] && <Photo src={photos[0].url} alt={t("photo.preview", { number: 1 })}/>}
        <div>
          <span className="eyebrow">{t("report.review.yourReport")}</span>
          <p>{description || t("report.review.noDescription")}</p>
          <span className="category-tag">{t("report.review.photoCount", { count: photos.length })}</span>{" "}
          <span className="category-tag" dir="ltr">{formatCoords(pin)}</span>
        </div>
      </div>
      <div className="form-stack">
        <label>{t("report.review.category")} <span className="optional">{t("common.optional")}</span>
          <select value={category} onChange={event => onCategory(event.target.value as Category | "")}>
            <option value="">{t("report.review.categoryUnknown")}</option>
            {categories.map(key => <option key={key} value={key}>{t(`category.${key}`)}</option>)}
          </select>
          <small className="field-hint">{t("report.review.categoryHint")}</small>
        </label>
        {team && <p className="category-guess" role="status"><Icon name="people" size={16}/><span>{t("report.review.team", { team })}</span></p>}
      </div>
      {similar.length > 0 && (
        <div className="similar-box">
          <h3><Icon name="people"/>{t("report.review.similarTitle")}</h3>
          <p>{t("report.review.similarText")}</p>
          {similar.map(issue => (
            <div className="similar-item" key={issue.id}>
              <div><strong>{pick(issue.title)}</strong><small>{t("report.review.distance", { meters: formatNumber(issue.distanceMeters) })} · {t("report.review.supporters", { count: formatNumber(supportersOf(issue)) })}</small></div>
              <button className="button secondary compact" onClick={() => onSupport(issue.id)}>{t("report.review.supportInstead")}</button>
            </div>
          ))}
          <label className="checkbox-row"><input type="checkbox" checked={duplicateChecked} onChange={event => onDuplicateChecked(event.target.checked)}/>{t("report.review.differentIssue")}</label>
        </div>
      )}
      <div className="info-note"><Icon name="building"/><p>{coverage} {t("report.review.next")}</p></div>
    </>
  );
}
