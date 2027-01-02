"use client";

import { useEffect, useRef } from "react";
import { useI18n } from "@/i18n/provider";
import type { Area } from "@/lib/api/types";
import { toLatLngs } from "@/lib/boundary";
import { defaultCenter } from "@/lib/geo";
import { textLabel } from "./text-label";
import { useLeafletMap } from "./use-leaflet-map";

/** Every area of a municipality with its name on it. Selecting one opens it. */
export function AreasMap({ areas, onSelect }: { areas: Area[]; onSelect: (area: Area) => void }) {
  const { t, pick } = useI18n();
  const host = useRef<HTMLDivElement>(null);
  const instance = useLeafletMap(host, { center: defaultCenter, scrollWheelZoom: true });
  const select = useRef(onSelect);
  useEffect(() => { select.current = onSelect; });

  useEffect(() => {
    if (!instance || areas.length === 0) return;
    const { L, map } = instance;
    const shapes = areas.map(area => L.polygon(toLatLngs(area.boundary), { className: "map-outline", weight: 2, fillOpacity: 0.12 })
      .bindTooltip(textLabel(pick(area.name)), { permanent: true, direction: "center", className: "area-label" })
      .on("click", () => select.current(area)));
    const layer = L.featureGroup(shapes).addTo(map);
    map.fitBounds(layer.getBounds(), { padding: [30, 30], maxZoom: 16 });
    return () => { layer.remove(); };
  }, [instance, areas, pick]);

  return <div className="neighborhood-map large-map"><div ref={host} className="leaflet-host" role="region" aria-label={t("areas.mapLabel")}/></div>;
}
