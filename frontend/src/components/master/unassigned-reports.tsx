"use client";

import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Icon } from "@/components/ui/icon";
import { LoadMore } from "@/components/ui/load-more";
import { QueryState } from "@/components/ui/query-state";
import { useI18n } from "@/i18n/provider";
import { staffApi } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { UnassignedReport } from "@/lib/api/types";
import { formatCoords } from "@/lib/geo";
import { fullDate } from "./full-date";

const firstPage: string | undefined = undefined;
const columns = ["report", "place", "sent", "nearest"] as const;

/**
 * For the platform administrator: the reports whose place no active municipality covers, with
 * the municipality that is nearest. Nothing is done here: drawing or widening an area routes them.
 * Closed at first: there can be many, and the dashboard below matters as much.
 */
export function UnassignedReports() {
  const { t, pick, locale, formatNumber } = useI18n();
  const [open, setOpen] = useState(false);
  const query = useInfiniteQuery({
    enabled: open,
    // Read again with the count above it, which the dashboard refreshes every minute.
    refetchInterval: 60_000,
    queryKey: ["admin", "unassigned-reports"],
    queryFn: ({ pageParam }) => unwrap(staffApi.GET("/v1/admin/reports/unassigned", { params: { query: { limit: 20, cursor: pageParam } } })),
    initialPageParam: firstPage,
    getNextPageParam: page => page.nextCursor ?? undefined,
  });
  const reports = query.data?.pages.flatMap(page => page.items) ?? [];

  function nearest({ nearest: place }: UnassignedReport) {
    if (!place) return <span className="muted">{t("master.noNearest")}</span>;
    const city = pick(place.name);
    // A distance of 0 means the area covers the place. Either the municipality's state keeps the report waiting,
    // or it was just activated or widened and the worker has not come round to the report yet.
    if (place.distanceMeters === 0) return place.status === "active" ? t("master.coveredActive", { city }) : t("master.coveredInactive", { city, status: t(`municipalities.status.${place.status}`) });
    const distance = place.distanceMeters < 1000 ? t("master.m", { count: formatNumber(place.distanceMeters) }) : t("master.km", { count: formatNumber(Math.round(place.distanceMeters / 100) / 10) });
    return t("master.nearest", { city, distance });
  }

  return (
    <section className="panel">
      <div className="panel-header"><div><h2><Icon name="pin" size={18}/> {t("master.unassignedTitle")}</h2><p>{t("master.unassignedText")}</p></div>
        <button type="button" className="button secondary compact" aria-expanded={open} onClick={() => setOpen(!open)}>{t(open ? "master.hideList" : "master.showList")}</button>
      </div>
      {open && <QueryState isPending={query.isPending} error={query.error} onRetry={() => void query.refetch()}/>}
      {open && reports.length > 0 && (
        <div className="table-scroll master-table">
          <table>
            <thead><tr>{columns.map(column => <th key={column}>{t(`master.unassignedColumns.${column}`)}</th>)}</tr></thead>
            <tbody>
              {reports.map(report => (
                <tr key={report.reportId}>
                  <th scope="row" dir="ltr">{report.refCode}</th>
                  <td><a dir="ltr" target="_blank" rel="noreferrer" href={`https://www.openstreetmap.org/?mlat=${report.location.lat}&mlon=${report.location.lng}#map=16/${report.location.lat}/${report.location.lng}`}>{formatCoords(report.location)}</a></td>
                  <td>{fullDate(locale, report.submittedAt)}</td>
                  <td>{nearest(report)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && query.hasNextPage && <div className="panel-body"><LoadMore query={query}/></div>}
    </section>
  );
}
