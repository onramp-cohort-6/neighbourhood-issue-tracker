"use client";

import { useEffect, useRef } from "react";
import type * as LeafletTypes from "leaflet";
import { useT } from "@/i18n/provider";
import { DEFAULT_ZOOM, municipalityCenter, PIN_ZOOM, type LatLng } from "@/lib/geo";
import type { Municipality } from "@/lib/issues";
import { markerIcon } from "./marker-icon";
import { useLeafletMap } from "./use-leaflet-map";

/** `unconfirmed` is set when the pin came from device GPS and the reporter has not confirmed it yet. */
export type Pin = LatLng & { unconfirmed?: boolean };

type Props = { pin?: Pin; municipality: Municipality; onChange: (pin?: Pin) => void };

/** Click or tap the map, or drag the pin, to say where the issue is. */
export function LocationPicker({ pin, municipality, onChange }: Props) {
  const t = useT();
  const host = useRef<HTMLDivElement>(null);
  const marker = useRef<LeafletTypes.Marker | null>(null);
  const change = useRef(onChange);
  const center = municipalityCenter[municipality];
  const instance = useLeafletMap(host, { center, touchDrag: true });

  useEffect(() => { change.current = onChange; }, [onChange]);

  // Click anywhere on the map to place or move the pin.
  useEffect(() => {
    if (!instance) return;
    const { map } = instance;
    const place = (event: LeafletTypes.LeafletMouseEvent) => change.current({ lat: event.latlng.lat, lng: event.latlng.lng });
    map.on("click", place);
    return () => { map.off("click", place); };
  }, [instance]);

  // Keep the marker in sync with the pin.
  useEffect(() => {
    if (!instance) return;
    const { L, map } = instance;
    if (!pin) { marker.current?.remove(); marker.current = null; return; }
    if (!marker.current) {
      marker.current = L.marker([pin.lat, pin.lng], { draggable: true, icon: markerIcon(L, "reported"), alt: t("report.location.pinLabel"), keyboard: true }).addTo(map);
      marker.current.on("dragend", () => { const at = marker.current!.getLatLng(); change.current({ lat: at.lat, lng: at.lng }); });
    } else marker.current.setLatLng([pin.lat, pin.lng]);
    marker.current.setIcon(markerIcon(L, pin.unconfirmed ? "draft" : "reported"));
    if (pin.unconfirmed) map.setView([pin.lat, pin.lng], PIN_ZOOM);
  }, [instance, pin, t]);

  // Opening a different municipality recentres the map (unless a pin is already placed).
  useEffect(() => { if (!pin) instance?.map.setView([center.lat, center.lng], DEFAULT_ZOOM); }, [instance, center.lat, center.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="location-picker-wrap">
      <div className="neighborhood-map location-picker">
        <div ref={host} className="leaflet-host" role="region" aria-label={t("report.location.mapLabel")}/>
      </div>
      <p className="small muted">
        {t("report.location.mapHint")}{" "}
        <button type="button" className="text-button" onClick={() => { const at = instance?.map.getCenter(); if (at) onChange({ lat: at.lat, lng: at.lng }); }}>{t("report.location.pinCenter")}</button>
        {pin && <> <button type="button" className="text-button" onClick={() => onChange(undefined)}>{t("report.location.clearPin")}</button></>}
      </p>
    </div>
  );
}
