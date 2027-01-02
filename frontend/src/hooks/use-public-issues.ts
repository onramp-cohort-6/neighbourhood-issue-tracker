"use client";

import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { publicApi } from "@/lib/api/client";
import { hasDevice, withDevice } from "@/lib/api/device";
import { unwrap } from "@/lib/api/errors";
import type { Category, Severity } from "@/lib/api/types";
import type { LatLng } from "@/lib/geo";
import type { PublicStatus } from "@/lib/issues";

// Everything under "issues" holds public issues, so one support can update them all (see useSupport).
export type PublicSort = "newest" | "most_upvoted" | "severity";
export type IssueQuery = {
  municipalityId?: string;
  /** Only with `municipalityId`: the areas are its own. */
  areaId?: string;
  search?: string;
  status?: PublicStatus[];
  category?: Category[];
  severity?: Severity[];
  ids?: string[];
  sort?: PublicSort;
  limit?: number;
};

const firstPage: string | undefined = undefined;

export function useIssueList(query: IssueQuery, enabled = true) {
  return useInfiniteQuery({
    queryKey: ["issues", "list", query],
    queryFn: ({ pageParam }) => unwrap(publicApi.GET("/v1/issues", { params: { query: { ...query, search: query.search || undefined, cursor: pageParam } } })),
    initialPageParam: firstPage,
    getNextPageParam: page => page.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** The numbers of one municipality, or of the whole platform when none is given. */
export function useIssueStats(municipalityId?: string) {
  return useQuery({
    queryKey: ["issues", "stats", municipalityId ?? "all"],
    queryFn: () => unwrap(publicApi.GET("/v1/issues/stats", { params: { query: { municipalityId } } })),
  });
}

export function useIssue(issueId: string) {
  return useQuery({
    queryKey: ["issues", "detail", issueId],
    queryFn: () => unwrap(publicApi.GET("/v1/issues/{issueId}", { params: { path: { issueId } } })),
  });
}

/** `bbox` is the visible area: `minLng,minLat,maxLng,maxLat`. */
export function useMapIssues(bbox: string | null, status?: PublicStatus[]) {
  return useQuery({
    queryKey: ["issues", "map", bbox, status],
    queryFn: () => unwrap(publicApi.GET("/v1/map/issues", { params: { query: { bbox: bbox!, status } } })),
    placeholderData: keepPreviousData,
    enabled: bbox !== null,
  });
}

/** Open issues close to a point: possible duplicates of what someone is reporting or reviewing. */
export function useNearbyIssues(at: LatLng | undefined, category?: Category) {
  return useQuery({
    queryKey: ["issues", "nearby", at, category],
    queryFn: () => unwrap(publicApi.GET("/v1/map/nearby", { params: { query: { lat: at!.lat, lng: at!.lng, category } } })),
    enabled: at !== undefined,
  });
}

/** This browser's reports. Asks again while a new one is still being sorted. */
export function useMyReports() {
  return useInfiniteQuery({
    queryKey: ["my-reports"],
    queryFn: ({ pageParam }) => withDevice(header => unwrap(publicApi.GET("/v1/reports/mine", { params: { header, query: { cursor: pageParam } } }))),
    initialPageParam: firstPage,
    getNextPageParam: page => page.nextCursor ?? undefined,
    // Without a device ID nothing was reported here, and looking is no reason to create one.
    enabled: hasDevice,
    refetchInterval: ({ state }) => (state.data?.pages[0]?.items.some(report => report.status === "received") ? 4000 : false),
  });
}
