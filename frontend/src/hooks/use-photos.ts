"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "@/i18n/provider";
import { maxPhotos, PhotoError, preparePhoto } from "@/lib/photo";

export type ChosenPhoto = { url: string; blob: Blob };

/** The photos someone is about to send, with previews. */
export function usePhotos() {
  const t = useT();
  const [photos, setPhotos] = useState<ChosenPhoto[]>([]);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState("");
  const urls = useRef(new Set<string>());

  useEffect(() => {
    const created = urls.current;
    return () => { created.forEach(url => URL.revokeObjectURL(url)); created.clear(); };
  }, []);

  async function add(files: FileList | null) {
    const chosen = Array.from(files ?? []);
    if (chosen.length === 0) return;
    setError("");
    if (photos.length + chosen.length > maxPhotos) { setError(t("photo.error.count", { count: maxPhotos })); return; }
    setPreparing(true);
    try {
      const ready: ChosenPhoto[] = [];
      for (const file of chosen) {
        const blob = await preparePhoto(file);
        const url = URL.createObjectURL(blob);
        urls.current.add(url);
        ready.push({ blob, url });
      }
      setPhotos(previous => [...previous, ...ready]);
    } catch (cause) {
      setError(t(`photo.error.${cause instanceof PhotoError ? cause.code : "read"}`));
    } finally {
      setPreparing(false);
    }
  }

  function remove(url: string) {
    URL.revokeObjectURL(url);
    urls.current.delete(url);
    setPhotos(previous => previous.filter(photo => photo.url !== url));
  }

  /** Puts the photos in a form the way the API reads them. */
  const appendTo = (form: FormData) => photos.forEach((photo, index) => form.append("photos", photo.blob, `photo-${index + 1}.jpg`));

  return { photos, preparing, error, add, remove, appendTo, full: photos.length >= maxPhotos };
}
