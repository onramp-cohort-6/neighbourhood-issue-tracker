"use client";

import { useEffect, useRef } from "react";
import type * as LeafletTypes from "leaflet";
import { Icon } from "@/components/ui/icon";
import { useI18n } from "@/i18n/provider";
import { DEFAULT_ZOOM, municipalityCenter } from "@/lib/geo";
import { localizedText, statuses, statusClass, type Issue, type Municipality } from "@/lib/issues";
import { markerIcon } from "./marker-icon";
import { useLeafletMap } from "./use-leaflet-map";

type Props = { issues: Issue[]; municipality: Municipality; onSelect: (issue: Issue) => void; large?: boolean };

export function NeighborhoodMap({ issues, municipality, onSelect, large = false }: Props) {
  const { t, locale } = useI18n();
  const host = useRef<HTMLDivElement>(null);
  const layer = useRef<LeafletTypes.LayerGroup | null>(null);
  const center = municipalityCenter[municipality];
  const instance = useLeafletMap(host, { center, scrollWheelZoom: large, touchDrag: large });

  useEffect(() => { instance?.map.setView([center.lat, center.lng], DEFAULT_ZOOM); }, [instance, center.lat, center.lng]);

  useEffect(() => {
    if (!instance) return;
    const { L, map } = instance;
    layer.current?.remove();
    layer.current = L.layerGroup().addTo(map);
    for (const issue of issues) {
      if (!issue.position) continue;
      const title = localizedText(issue, locale).title;
      L.marker([issue.position.lat, issue.position.lng], { icon: markerIcon(L, statusClass[issue.status], issue.status === "resolved" ? "check" : "pin"), title, alt: t("issue.view", { title }), keyboard: true })
        .on("click", () => onSelect(issue))
        .addTo(layer.current);
    }
  }, [instance, issues, locale, t, onSelect]);

  return (
    <div className={`neighborhood-map ${large ? "large-map" : ""}`}>
      <div ref={host} className="leaflet-host" role="region" aria-label={t("map.label", { city: t(`municipality.${municipality}`) })}/>
      <div className="map-city"><Icon name="pin" size={15}/>{t(`municipality.${municipality}`)}</div>
      <div className="map-legend">
        {statuses.map(status => <span key={status}><i className={statusClass[status]}/>{t(`status.${status}`)}</span>)}
      </div>
    </div>
  );
}
