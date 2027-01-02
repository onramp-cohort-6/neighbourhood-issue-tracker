"use client";

import { useState } from "react";
import { NeighborhoodMap } from "@/components/map/neighborhood-map";
import { Icon } from "@/components/ui/icon";
import { usePublicAreas } from "@/hooks/use-areas";
import { useDebounced } from "@/hooks/use-debounced";
import { useIssueList, useMapIssues } from "@/hooks/use-public-issues";
import { useI18n } from "@/i18n/provider";
import { errorText } from "@/lib/api/errors";
import { defaultFilters, FiltersBar, type IssueFilters } from "./filters-bar";

type Props = { municipalityId: string; cityName: string; onSelect: (id: string) => void };

/** The full map: opens on the chosen municipality, then loads whatever area is in view. */
export function MapExplorer({ municipalityId, cityName, onSelect }: Props) {
  const { t } = useI18n();
  const [filters, setFilters] = useState<IssueFilters>(defaultFilters);
  const [bbox, setBbox] = useState<string | null>(null);
  const home = useIssueList({ municipalityId, limit: 100 });
  const areas = usePublicAreas(municipalityId).data?.items;
  const area = useMapIssues(useDebounced(bbox), filters.status === "all" ? undefined : [filters.status]);
  const issues = area.data?.items.filter(issue => filters.category === "all" || issue.category === filters.category);

  return (
    <section className="issues-section">
      <FiltersBar filters={filters} onChange={setFilters} compact/>
      <div className="panel full-map">
        <NeighborhoodMap issues={issues ?? []} fitTo={home.data?.pages[0].items} areas={areas} cityName={cityName} onSelect={onSelect} onMove={setBbox} large/>
        {area.error && <p className="form-error" role="alert">{errorText(area.error, t)}</p>}
        <p className="map-disclaimer"><Icon name="help" size={15}/>{t(area.data?.truncated ? "browser.mapTruncated" : "browser.mapDisclaimer")}</p>
      </div>
    </section>
  );
}
