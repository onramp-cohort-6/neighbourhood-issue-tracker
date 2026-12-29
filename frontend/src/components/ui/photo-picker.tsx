"use client";

import type { usePhotos } from "@/hooks/use-photos";
import { useT } from "@/i18n/provider";
import { maxPhotos, photoTypes } from "@/lib/photo";
import { Icon } from "./icon";
import { Photo } from "./photo";

export function PhotoPicker({ picker, label }: { picker: ReturnType<typeof usePhotos>; label: string }) {
  const t = useT();
  return (
    <div className="photo-picker">
      {!picker.full && (
        <label className={`upload-zone ${picker.photos.length > 0 ? "compact" : ""}`} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); void picker.add(event.dataTransfer.files); }}>
          <span className="upload-icon"><Icon name="camera" size={31}/></span>
          <strong>{t(picker.preparing ? "photo.preparing" : "photo.drop")}</strong>
          <span>{t("photo.choose")}</span>
          <small>{t("photo.limits", { count: maxPhotos })}</small>
          <input aria-label={label} type="file" multiple accept={photoTypes} disabled={picker.preparing}
            onChange={event => { void picker.add(event.target.files); event.target.value = ""; }}/>
        </label>
      )}
      {picker.photos.length > 0 && (
        <ul className="photo-list">
          {picker.photos.map((photo, index) => (
            <li key={photo.url}>
              <Photo src={photo.url} alt={t("photo.preview", { number: index + 1 })}/>
              <button type="button" className="icon-button" aria-label={t("photo.remove", { number: index + 1 })} onClick={() => picker.remove(photo.url)}><Icon name="close" size={16}/></button>
            </li>
          ))}
        </ul>
      )}
      {picker.error && <p className="form-error" role="alert">{picker.error}</p>}
    </div>
  );
}
