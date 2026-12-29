"use client";

import { useEffect, useRef } from "react";
import type * as LeafletTypes from "leaflet";
import { Icon } from "@/components/ui/icon";
import { useI18n } from "@/i18n/provider";
import type { PublicIssue } from "@/lib/api/types";
import { defaultCenter, isInLebanon } from "@/lib/geo";
import { stageClass, stages, statusClass } from "@/lib/issues";
import { markerIcon } from "./marker-icon";
import { useLeafletMap } from "./use-leaflet-map";

type Props = {
  issues: PublicIssue[];
  /** The map moves to show these when they change. */
  fitTo?: PublicIssue[];
  cityName: string;
  onSelect: (issueId: string) => void;
  /** Gets the visible area as `minLng,minLat,maxLng,maxLat`. */
  onMove?: (bbox: string) => void;
  large?: boolean;
};

export function NeighborhoodMap({ issues, fitTo, cityName, onSelect, onMove, large = false }: Props) {
  const { t, pick } = useI18n();
  const host = useRef<HTMLDivElement>(null);
  const layer = useRef<LeafletTypes.LayerGroup | null>(null);
  const instance = useLeafletMap(host, { center: defaultCenter, scrollWheelZoom: large, touchDrag: large });

  useEffect(() => {
    if (!instance || !onMove) return;
    const { map } = instance;
    const report = () => {
      const area = map.getBounds();
      onMove([area.getWest(), area.getSouth(), area.getEast(), area.getNorth()].map(value => value.toFixed(5)).join(","));
    };
    report();
    map.on("moveend", report);
    return () => { map.off("moveend", report); };
  }, [instance, onMove]);

  // A support changes the list but not where the issues are, and must not move the map.
  const area = (fitTo ?? []).filter(issue => isInLebanon(issue.location)).map(issue => `${issue.location.lat},${issue.location.lng}`).join(" ");
  useEffect(() => {
    if (!instance || !area) return;
    const points = area.split(" ").map(point => point.split(",").map(Number) as [number, number]);
    instance.map.fitBounds(instance.L.latLngBounds(points), { padding: [40, 40], maxZoom: 15 });
  }, [instance, area]);

  useEffect(() => {
    if (!instance) return;
    const { L, map } = instance;
    layer.current?.remove();
    layer.current = L.layerGroup().addTo(map);
    for (const issue of issues) {
      const title = pick(issue.title);
      L.marker([issue.location.lat, issue.location.lng], { icon: markerIcon(L, statusClass[issue.status], issue.status === "resolved" ? "check" : "pin"), title, alt: t("issue.view", { title }), keyboard: true })
        .on("click", () => onSelect(issue.id))
        .addTo(layer.current);
    }
  }, [instance, issues, pick, t, onSelect]);

  return (
    <div className={`neighborhood-map ${large ? "large-map" : ""}`}>
      <div ref={host} className="leaflet-host" role="region" aria-label={t("map.label", { city: cityName })}/>
      <div className="map-city"><Icon name="pin" size={15}/>{cityName}</div>
      <div className="map-legend">
        {stages.map(stage => <span key={stage}><i className={stageClass[stage]}/>{t(`stage.${stage}`)}</span>)}
      </div>
    </div>
  );
}
