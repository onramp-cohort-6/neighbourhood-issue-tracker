"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "@/i18n/provider";
import { mediaUrl } from "@/lib/api/client";
import { dominantColors, hexOf } from "@/lib/logo-colors";

/** The logo is drawn at most this large: enough to point at a detail, small enough to read fast. */
const SIZE = 220;

type Props = { logoUrl: string; color: string; onPick: (color: string) => void };

/**
 * The logo, to take the theme colour from: its main colours as ready buttons, and the logo
 * itself to click on for the colour at any point. Nothing is chosen until the person picks.
 */
export function LogoColors({ logoUrl, color, onPick }: Props) {
  const t = useT();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [colors, setColors] = useState<string[]>([]);
  const [under, setUnder] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    // Fetched rather than drawn from an <img>: a canvas only gives its pixels back for an
    // image the API allowed this page to read.
    fetch(mediaUrl(logoUrl))
      .then(response => (response.ok ? response.blob() : Promise.reject(new Error("logo"))))
      .then(blob => createImageBitmap(blob))
      .then(bitmap => {
        const target = canvas.current;
        const context = target?.getContext("2d", { willReadFrequently: true });
        if (!current || !target || !context) return bitmap.close();
        const ratio = Math.min(1, SIZE / Math.max(bitmap.width, bitmap.height));
        target.width = Math.max(1, Math.round(bitmap.width * ratio));
        target.height = Math.max(1, Math.round(bitmap.height * ratio));
        context.clearRect(0, 0, target.width, target.height);
        context.drawImage(bitmap, 0, 0, target.width, target.height);
        bitmap.close();
        setColors(dominantColors(context.getImageData(0, 0, target.width, target.height).data));
        setFailed(false);
      })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [logoUrl]);

  /** The colour under the pointer, or null on the see-through background. */
  function colorAt(event: React.PointerEvent<HTMLCanvasElement>): string | null {
    const target = event.currentTarget;
    const box = target.getBoundingClientRect();
    const x = Math.min(target.width - 1, Math.max(0, Math.floor(((event.clientX - box.left) / box.width) * target.width)));
    const y = Math.min(target.height - 1, Math.max(0, Math.floor(((event.clientY - box.top) / box.height) * target.height)));
    const [r, g, b, alpha] = target.getContext("2d", { willReadFrequently: true })?.getImageData(x, y, 1, 1).data ?? [0, 0, 0, 0];
    return alpha < 128 ? null : hexOf(r, g, b);
  }

  if (failed) return null;
  return (
    <div className="logo-colors">
      <strong>{t("settings.fromLogo")}</strong>
      <p className="muted small">{t("settings.fromLogoHint")}</p>
      <div className="logo-colors-row">
        <canvas
          ref={canvas}
          className="logo-canvas"
          role="img"
          aria-label={t("settings.logoToPick")}
          onPointerMove={event => setUnder(colorAt(event))}
          onPointerLeave={() => setUnder(null)}
          onPointerDown={event => { const picked = colorAt(event); if (picked) onPick(picked); }}
        />
        <div className="logo-colors-side">
          <div className="swatches" role="group" aria-label={t("settings.fromLogo")}>
            {colors.map(found => (
              <button key={found} type="button" className="swatch" style={{ background: found }} aria-label={found} aria-pressed={color.toLowerCase() === found} onClick={() => onPick(found)}/>
            ))}
          </div>
          <p className="under-pointer" aria-hidden="true">
            <span style={{ background: under ?? "transparent" }}/>
            <code dir="ltr">{under ?? t("settings.pointAtLogo")}</code>
          </p>
        </div>
      </div>
    </div>
  );
}
