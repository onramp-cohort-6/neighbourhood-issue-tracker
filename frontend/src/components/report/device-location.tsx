"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/icon";
import { useT } from "@/i18n/provider";
import { formatCoords, type LatLng } from "@/lib/geo";
import type { Pin } from "@/components/map/location-picker";

type Problem = "denied" | "unavailable" | null;

type Props = { pin?: Pin; onLocate: (position: LatLng) => void; onConfirm: () => void; onDismiss: () => void };

/**
 * Optional device GPS. It only drops a draft pin as a starting point: where the reporter
 * stands may differ from where the issue is, so they confirm it or move the pin. Nothing is routed from it.
 */
export function DeviceLocation({ pin, onLocate, onConfirm, onDismiss }: Props) {
  const t = useT();
  const [locating, setLocating] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);

  function locate() {
    if (!("geolocation" in navigator)) { setProblem("unavailable"); return; }
    setLocating(true);
    setProblem(null);
    navigator.geolocation.getCurrentPosition(
      position => { setLocating(false); onLocate({ lat: position.coords.latitude, lng: position.coords.longitude }); },
      error => { setLocating(false); setProblem(error.code === error.PERMISSION_DENIED ? "denied" : "unavailable"); },
      { timeout: 10000 },
    );
  }

  if (pin?.unconfirmed) {
    return (
      <div className="notice"><Icon name="pin"/><div>
        <p>{t("report.location.gps.found", { coords: formatCoords(pin) })}</p>
        <div className="inline-actions">
          <button type="button" className="button secondary compact" onClick={onConfirm}>{t("report.location.gps.confirm")}</button>
          <button type="button" className="text-button" onClick={onDismiss}>{t("report.location.gps.dismiss")}</button>
        </div>
      </div></div>
    );
  }
  return (
    <div>
      <button type="button" className="button secondary compact" disabled={locating} onClick={locate}><Icon name="pin" size={16}/>{t(locating ? "report.location.gps.locating" : "report.location.gps.use")}</button>
      {problem && <p className="small muted" role="status">{t(`report.location.gps.${problem}`)}</p>}
    </div>
  );
}
