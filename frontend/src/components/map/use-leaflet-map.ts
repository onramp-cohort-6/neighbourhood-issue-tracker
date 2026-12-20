"use client";

import { useEffect, useState, type RefObject } from "react";
import type * as LeafletTypes from "leaflet";
import "leaflet/dist/leaflet.css";
import { DEFAULT_ZOOM, lebanonBounds, tileAttribution, tileUrl, type LatLng } from "@/lib/geo";

export type Leaflet = typeof LeafletTypes;
export type MapInstance = { L: Leaflet; map: LeafletTypes.Map };

type Options = {
  center: LatLng;
  zoom?: number;
  /** Wheel zoom hijacks page scrolling, so only full-page maps enable it. */
  scrollWheelZoom?: boolean;
  /** One-finger dragging traps page scrolling on phones; small maps can turn it off. */
  touchDrag?: boolean;
};

/** Creates a Leaflet map in the referenced element (browser only) and returns it once ready. */
export function useLeafletMap(host: RefObject<HTMLDivElement | null>, { center, zoom = DEFAULT_ZOOM, scrollWheelZoom = false, touchDrag = true }: Options) {
  const [instance, setInstance] = useState<MapInstance | null>(null);
  const { lat, lng } = center;

  useEffect(() => {
    let disposed = false;
    let created: LeafletTypes.Map | undefined;
    void import("leaflet").then(module => {
      const L = ((module as unknown as { default?: Leaflet }).default ?? module) as Leaflet;
      if (disposed || !host.current) return;
      created = L.map(host.current, {
        center: [lat, lng], zoom, minZoom: 8, scrollWheelZoom, zoomControl: false,
        dragging: touchDrag || !L.Browser.mobile,
        maxBounds: lebanonBounds, maxBoundsViscosity: 0.9,
      });
      L.control.zoom({ position: "topright" }).addTo(created);
      L.tileLayer(tileUrl, { maxZoom: 19, attribution: tileAttribution }).addTo(created);
      setInstance({ L, map: created });
    });
    return () => { disposed = true; created?.remove(); setInstance(null); };
    // The map is created once per mount; later center changes use setView in the callers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return instance;
}
