"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { publicApi, staffApi } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { AreaInput, Boundary, LocalizedText } from "@/lib/api/types";

const KEPT_MS = 5 * 60_000;

/** The named parts of the signed-in person's municipality, with their outlines. */
export function useAreas() {
  return useQuery({ queryKey: ["staff", "areas"], queryFn: () => unwrap(staffApi.GET("/v1/staff/areas")), staleTime: KEPT_MS });
}

/** The same list for residents, who have no sign-in. */
export function usePublicAreas(municipalityId: string) {
  return useQuery({
    queryKey: ["areas", municipalityId],
    queryFn: () => unwrap(publicApi.GET("/v1/municipalities/{municipalityId}/areas", { params: { path: { municipalityId } } })),
    staleTime: KEPT_MS,
    enabled: Boolean(municipalityId),
  });
}

/** For managers. An issue is in the areas that cover it, so a new outline changes the board at once. */
export function useAreaActions() {
  const queryClient = useQueryClient();
  const refresh = () => {
    for (const queryKey of [["staff", "areas"], ["staff", "issues"], ["areas"]]) void queryClient.invalidateQueries({ queryKey });
  };
  const save = useMutation({
    mutationFn: ({ areaId, ...body }: { areaId?: string; name: LocalizedText; boundary?: Boundary }) => areaId
      ? unwrap(staffApi.PATCH("/v1/staff/areas/{areaId}", { params: { path: { areaId } }, body }))
      : unwrap(staffApi.POST("/v1/staff/areas", { body: body as AreaInput })),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (areaId: string) => unwrap(staffApi.DELETE("/v1/staff/areas/{areaId}", { params: { path: { areaId } } })),
    onSuccess: refresh,
  });
  return { save, remove };
}
