"use client";

import { useEffect, useRef, useState } from "react";
import type * as LeafletTypes from "leaflet";
import { useT } from "@/i18n/provider";
import type { Boundary } from "@/lib/api/types";
import { defaultCenter, type LatLng } from "@/lib/geo";
import { useLeafletMap } from "./use-leaflet-map";

/** GeoJSON wants longitude first and a ring that ends where it starts. */
export function toBoundary(points: LatLng[]): Boundary | undefined {
  if (points.length < 3) return undefined;
  const ring = points.map(({ lat, lng }) => [lng, lat]);
  return { type: "Polygon", coordinates: [[...ring, ring[0]]] };
}

/** Reads a pasted GeoJSON polygon, alone or inside a Feature or a FeatureCollection. */
export function parseBoundary(text: string): Boundary | undefined {
  try {
    let value = JSON.parse(text);
    if (value?.type === "FeatureCollection") value = value.features?.[0];
    if (value?.type === "Feature") value = value.geometry;
    if ((value?.type === "Polygon" || value?.type === "MultiPolygon") && Array.isArray(value.coordinates)) return { type: value.type, coordinates: value.coordinates };
  } catch { /* Not JSON. */ }
  return undefined;
}

type Props = { onChange: (boundary?: Boundary) => void };

/** Draws the area of a municipality: each click adds a corner. A GeoJSON file can be pasted instead. */
export function BoundaryEditor({ onChange }: Props) {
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
    onChange(toBoundary(next));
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

  useEffect(() => {
    if (!instance) return;
    shape.current?.remove();
    shape.current = points.length ? instance.L.polygon(points.map(point => [point.lat, point.lng]), { color: "#2f6b4a" }).addTo(instance.map) : null;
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
          onChange={event => { const text = event.target.value; setPasted(text); setPoints([]); onChange(text.trim() ? parseBoundary(text) : undefined); }}/>
        {pasted.trim() && <p className={pastedBoundary ? "small muted" : "form-error"} role="status">{t(pastedBoundary ? "municipalities.pasteOk" : "municipalities.pasteBad")}</p>}
      </details>
    </div>
  );
}
