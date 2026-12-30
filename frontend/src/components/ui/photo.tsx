"use client";

/* eslint-disable @next/next/no-img-element -- Previews are local files, and the API already resizes the rest and signs their links. */
import { useState } from "react";
import { useT } from "@/i18n/provider";

/** A photo, or a plain box saying it is unavailable when its file cannot be loaded. */
export function Photo(props: React.ImgHTMLAttributes<HTMLImageElement> & { alt: string }) {
  const t = useT();
  const [failed, setFailed] = useState<string | null>(null);
  if (props.src && failed === props.src) return <span className="photo-unavailable" role="img" aria-label={props.alt}>{t("detail.photoUnavailable")}</span>;
  return (
    <img
      {...props}
      alt={props.alt}
      onError={event => {
        setFailed(typeof props.src === "string" ? props.src : null);
        props.onError?.(event);
      }}
    />
  );
}
