"use client";

import { Icon } from "@/components/ui/icon";
import { Photo } from "@/components/ui/photo";
import { useT } from "@/i18n/provider";

type Props = { photo: string; onUpload: (file?: File) => void; onRemove: () => void };

export function PhotoStep({ photo, onUpload, onRemove }: Props) {
  const t = useT();
  return (
    <>
      <p className="muted">{t("report.photo.intro")}</p>
      <label className={`upload-zone ${photo ? "has-photo" : ""}`} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); onUpload(event.dataTransfer.files[0]); }}>
        {photo ? <Photo src={photo} alt={t("report.photo.alt")}/> : (
          <>
            <span className="upload-icon"><Icon name="camera" size={31}/></span>
            <strong>{t("report.photo.drop")}</strong><span>{t("report.photo.choose")}</span><small>{t("report.photo.limits")}</small>
          </>
        )}
        <input aria-label={t("report.photo.inputLabel")} type="file" accept="image/jpeg,image/png,image/webp" onChange={event => onUpload(event.target.files?.[0])}/>
      </label>
      {photo && <p className="muted small">{t("report.photo.added")} <button type="button" className="text-button" onClick={onRemove}>{t("report.photo.remove")}</button></p>}
      <div className="info-note"><Icon name="shield"/><div><strong>{t("report.photo.privacyTitle")}</strong><p>{t("report.photo.privacyText")}</p></div></div>
    </>
  );
}
