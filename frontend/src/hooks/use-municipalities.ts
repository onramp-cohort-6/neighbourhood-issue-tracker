"use client";

import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { useI18n } from "@/i18n/provider";
import { publicApi } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";

export function useMunicipalities() {
  const { pick } = useI18n();
  const query = useQuery({
    queryKey: ["municipalities"],
    queryFn: () => unwrap(publicApi.GET("/v1/municipalities")),
    staleTime: 5 * 60_000,
  });
  const items = query.data?.items;
  const nameOf = useCallback((id: string | null | undefined) => pick(items?.find(item => item.id === id)?.name), [items, pick]);
  return { ...query, items: items ?? [], nameOf };
}
