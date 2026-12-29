"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { staffApi } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { AuditAction, AuditEntry, FieldRoleChange, FieldRoleInput, MemberChange, MemberInvite, MunicipalityChange, MunicipalityInput } from "@/lib/api/types";

const firstPage: string | undefined = undefined;

function useInvalidate(...keys: string[][]) {
  const queryClient = useQueryClient();
  return () => { for (const queryKey of keys) void queryClient.invalidateQueries({ queryKey }); };
}

/** Inviting, changing or sending a link also changes how many people each team has. */
export function useMemberActions() {
  const refresh = useInvalidate(["staff", "members"], ["staff", "field-roles"]);
  const invite = useMutation({ mutationFn: (body: MemberInvite) => unwrap(staffApi.POST("/v1/staff/members", { body })), onSuccess: refresh });
  const change = useMutation({
    mutationFn: ({ accountId, ...body }: MemberChange & { accountId: string }) => unwrap(staffApi.PATCH("/v1/staff/members/{accountId}", { params: { path: { accountId } }, body })),
    onSuccess: refresh,
  });
  const newLink = useMutation({ mutationFn: (accountId: string) => unwrap(staffApi.POST("/v1/staff/members/{accountId}/setup-link", { params: { path: { accountId } } })) });
  return { invite, change, newLink };
}

export function useFieldRoleSave() {
  const refresh = useInvalidate(["staff", "field-roles"]);
  return useMutation({
    mutationFn: ({ fieldRoleId, ...body }: FieldRoleChange & { fieldRoleId?: string }) => fieldRoleId
      ? unwrap(staffApi.PATCH("/v1/staff/field-roles/{fieldRoleId}", { params: { path: { fieldRoleId } }, body }))
      : unwrap(staffApi.POST("/v1/staff/field-roles", { body: body as FieldRoleInput })),
    onSuccess: refresh,
  });
}

export type AuditFilters = { targetType?: AuditEntry["target"]["type"]; action?: AuditAction };

export function useAuditLog(filters: AuditFilters) {
  return useInfiniteQuery({
    queryKey: ["staff", "audit-log", filters],
    queryFn: ({ pageParam }) => unwrap(staffApi.GET("/v1/staff/audit-log", { params: { query: { ...filters, limit: 30, cursor: pageParam } } })),
    initialPageParam: firstPage,
    getNextPageParam: page => page.nextCursor ?? undefined,
  });
}

export function useAdminMunicipalities() {
  return useQuery({ queryKey: ["admin", "municipalities"], queryFn: () => unwrap(staffApi.GET("/v1/admin/municipalities")) });
}

export function useMunicipalityActions() {
  // The public list of municipalities changes too: residents pick from it.
  const refresh = useInvalidate(["admin", "municipalities"], ["admin", "overview"], ["municipalities"]);
  const save = useMutation({
    mutationFn: ({ municipalityId, ...body }: MunicipalityChange & { municipalityId?: string; slug?: string }) => municipalityId
      ? unwrap(staffApi.PATCH("/v1/admin/municipalities/{municipalityId}", { params: { path: { municipalityId } }, body }))
      : unwrap(staffApi.POST("/v1/admin/municipalities", { body: body as MunicipalityInput })),
    onSuccess: refresh,
  });
  const addManager = useMutation({
    mutationFn: ({ municipalityId, ...body }: { municipalityId: string; email: string; displayName: string }) =>
      unwrap(staffApi.POST("/v1/admin/municipalities/{municipalityId}/managers", { params: { path: { municipalityId } }, body })),
    onSuccess: refresh,
  });
  return { save, addManager };
}

export function useChangePassword() {
  return useMutation({ mutationFn: (body: { currentPassword: string; newPassword: string }) => unwrap(staffApi.POST("/v1/auth/password", { body })) });
}
