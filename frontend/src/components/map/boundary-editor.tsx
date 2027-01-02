"use client";

import { useEffect, useRef, useState } from "react";
import type * as LeafletTypes from "leaflet";
import { useT } from "@/i18n/provider";
import type { Boundary } from "@/lib/api/types";
import { parseBoundary, toBoundary, type LatLngs } from "@/lib/boundary";
import { defaultCenter, type LatLng } from "@/lib/geo";
import { useLeafletMap } from "./use-leaflet-map";

type Props = {
  /** `started` tells an outline that was begun and is not valid yet from a map nobody touched: both have no boundary. */
  onChange: (boundary?: Boundary, started?: boolean) => void;
  /** Outlines that are already there, drawn in grey under the new one. */
  backdrop?: LatLngs[];
  /** Where the map opens. Without it, the map opens on the backdrop. */
  fitTo?: LatLng[];
};

/** Draws an outline, of a municipality or of an area: each click adds a corner. A GeoJSON file can be pasted instead. */
export function BoundaryEditor({ onChange, backdrop, fitTo }: Props) {
  const t = useT();
  const host = useRef<HTMLDivElement>(null);
  const shape = useRef<LeafletTypes.Polygon | null>(null);
  const [points, setPoints] = useState<LatLng[]>([]);
  const [pasted, setPasted] = useState("");
  const instance = useLeafletMap(host, { center: defaultCenter, scrollWheelZoom: true });
  const pastedBoundary = pasted.trim() ? parseBoundary(pasted) : undefined;

  function update(next: LatLng[]) {
    setPoints(next);
    setPasted("");
    onChange(toBoundary(next), next.length > 0);
  }
  const add = useRef(update);
  const current = useRef(points);
  useEffect(() => { add.current = update; current.current = points; });

  useEffect(() => {
    if (!instance) return;
    const click = (event: LeafletTypes.LeafletMouseEvent) => add.current([...current.current, { lat: event.latlng.lat, lng: event.latlng.lng }]);
    instance.map.on("click", click);
    return () => { instance.map.off("click", click); };
  }, [instance]);

  // The lists are new on every render of the parent; their text is not.
  const fitted = useRef<LeafletTypes.Map | null>(null);
  const backdropKey = JSON.stringify(backdrop ?? []);
  const fitKey = JSON.stringify(fitTo ?? []);
  useEffect(() => {
    if (!instance) return;
    const { L, map } = instance;
    const outlines: LatLngs[] = JSON.parse(backdropKey);
    const points: LatLng[] = JSON.parse(fitKey);
    const layer = L.layerGroup(outlines.map(outline => L.polygon(outline, { className: "map-outline backdrop", weight: 1.5, dashArray: "5 5", fillOpacity: 0.08, interactive: false }))).addTo(map);
    const corners = points.length > 0 ? points.map(point => [point.lat, point.lng] as [number, number]) : outlines.flatMap(outline => outline.flatMap(polygon => polygon.flat()));
    // Fitted once: fresh issues or a colleague's new area must not move the map under somebody drawing.
    if (corners.length > 0 && fitted.current !== map) {
      map.fitBounds(L.latLngBounds(corners), { padding: [30, 30], maxZoom: 16 });
      fitted.current = map;
    }
    return () => { layer.remove(); };
  }, [instance, backdropKey, fitKey]);

  useEffect(() => {
    if (!instance) return;
    shape.current?.remove();
    shape.current = points.length ? instance.L.polygon(points.map(point => [point.lat, point.lng]), { className: "map-outline" }).addTo(instance.map) : null;
  }, [instance, points]);

  return (
    <div className="boundary-editor">
      <div className="neighborhood-map location-picker"><div ref={host} className="leaflet-host" role="region" aria-label={t("municipalities.boundaryMap")}/></div>
      <p className="small muted">
        {t("municipalities.boundaryHint", { count: points.length })}{" "}
        {points.length > 0 && <><button type="button" className="text-button" onClick={() => update(points.slice(0, -1))}>{t("municipalities.undo")}</button> <button type="button" className="text-button" onClick={() => update([])}>{t("municipalities.clear")}</button></>}
      </p>
      <details>
        <summary>{t("municipalities.paste")}</summary>
        <textarea rows={4} dir="ltr" value={pasted} placeholder='{"type":"Polygon","coordinates":[[[35.5,33.9], ...]]}'
          onChange={event => { const text = event.target.value; setPasted(text); setPoints([]); onChange(text.trim() ? parseBoundary(text) : undefined, text.trim() !== ""); }}/>
        {pasted.trim() && <p className={pastedBoundary ? "small muted" : "form-error"} role="status">{t(pastedBoundary ? "municipalities.pasteOk" : "municipalities.pasteBad")}</p>}
      </details>
    </div>
  );
}
