import { renderToStaticMarkup } from "react-dom/server";
import { Icon } from "@/components/ui/icon";
import type { Leaflet } from "./use-leaflet-map";

/** A round map marker styled like the rest of the app. `tone` picks the colour (a status class or "draft"). */
export function markerIcon(L: Leaflet, tone: string, glyph: "pin" | "check" = "pin") {
  return L.divIcon({
    className: "map-marker-wrap",
    html: renderToStaticMarkup(<span className={`map-marker ${tone}`}><Icon name={glyph} size={17}/></span>),
    iconSize: [34, 34],
    iconAnchor: [17, 17],
  });
}
