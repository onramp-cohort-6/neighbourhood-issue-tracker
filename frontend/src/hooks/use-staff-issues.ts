"use client";

import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { staffApi } from "@/lib/api/client";
import { hasCode, unwrap } from "@/lib/api/errors";
import type { Severity, StaffIssueDetail } from "@/lib/api/types";
import { stageStatuses, type Stage } from "@/lib/issues";

export type BoardFilters = {
  fieldRoleId?: string;
  areaId?: string;
  severity?: Severity;
  search?: string;
  /** Only the issues the AI could not classify, or was told to leave to a person. */
  needsReview?: boolean;
  /** Only the issues assigned to the person who is signed in. */
  assignedToMe?: boolean;
};

const firstPage: string | undefined = undefined;
const detailKey = (issueId: string) => ["staff", "issue", issueId];

/** One column of the board, most urgent first. */
export function useBoardColumn(stage: Stage | "closed", filters: BoardFilters, enabled = true) {
  return useInfiniteQuery({
    queryKey: ["staff", "issues", stage, filters],
    queryFn: ({ pageParam }) => unwrap(staffApi.GET("/v1/staff/issues", {
      params: {
        query: {
          status: stageStatuses[stage],
          fieldRoleId: filters.fieldRoleId,
          areaId: filters.areaId,
          needsReview: filters.needsReview ? "true" : undefined,
          assignedToMe: filters.assignedToMe ? "true" : undefined,
          severity: filters.severity && [filters.severity],
          search: filters.search || undefined,
          sort: stage === "reported" || stage === "inProgress" ? "priority" : "newest",
          limit: 30,
          cursor: pageParam,
        },
      },
    })),
    initialPageParam: firstPage,
    getNextPageParam: page => page.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    // Reports keep coming in and colleagues move cards while the board is open.
    refetchInterval: 60_000,
    enabled,
  });
}

export function useDashboardSummary() {
  // Read again as often as the columns of the board, so the counts and the recent activity above them do not fall behind.
  return useQuery({ queryKey: ["staff", "summary"], queryFn: () => unwrap(staffApi.GET("/v1/staff/dashboard/summary")), refetchInterval: 60_000 });
}

export function useFieldRoles() {
  return useQuery({ queryKey: ["staff", "field-roles"], queryFn: () => unwrap(staffApi.GET("/v1/staff/field-roles")), staleTime: 5 * 60_000 });
}

/** Only managers may list the staff: pass `false` for anyone else, and nothing is asked. */
export function useMembers(enabled = true) {
  return useQuery({ queryKey: ["staff", "members"], queryFn: () => unwrap(staffApi.GET("/v1/staff/members")), staleTime: 60_000, enabled });
}

export function useStaffIssue(issueId: string) {
  return useQuery({ queryKey: detailKey(issueId), queryFn: () => unwrap(staffApi.GET("/v1/staff/issues/{issueId}", { params: { path: { issueId } } })) });
}

/** Refreshes the board and, after someone else's change, the issue itself. */
function useRefresh() {
  const queryClient = useQueryClient();
  return (issueId?: string) => {
    void queryClient.invalidateQueries({ queryKey: ["staff", "issues"] });
    void queryClient.invalidateQueries({ queryKey: ["staff", "summary"] });
    if (issueId) void queryClient.invalidateQueries({ queryKey: detailKey(issueId) });
  };
}

/**
 * A change to an issue. `call` sends the `version` it was shown with; if the issue changed since,
 * the API refuses and the new state is loaded, so the person decides again with the facts.
 */
export function useIssueChange<Input>(issueId: string, call: (input: Input) => Promise<StaffIssueDetail>, onDone?: () => void) {
  const queryClient = useQueryClient();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: call,
    onSuccess: issue => {
      queryClient.setQueryData(detailKey(issueId), issue);
      refresh();
      onDone?.();
    },
    onError: error => { if (hasCode(error, "VERSION_CONFLICT") || hasCode(error, "INVALID_TRANSITION")) refresh(issueId); },
  });
}

/** After a transfer the issue is no longer this municipality's to open. */
export function useIssueTransfer(issueId: string, version: number, onDone: () => void) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ toMunicipalityId, note }: { toMunicipalityId: string; note?: string }) =>
      unwrap(staffApi.POST("/v1/staff/issues/{issueId}/transfer", { params: { path: { issueId } }, body: { toMunicipalityId, version, note } })),
    onSuccess: () => { onDone(); refresh(); },
    onError: error => { if (hasCode(error, "VERSION_CONFLICT")) refresh(issueId); },
  });
}
