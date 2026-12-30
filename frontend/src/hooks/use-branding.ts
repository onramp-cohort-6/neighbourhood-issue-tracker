"use client";

import { useQuery } from "@tanstack/react-query";
import { useBrandColor } from "@/components/theme/theme-provider";
import { publicApi } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { useMunicipalities } from "./use-municipalities";

export type Branding = { themeColor: string | null; logoUrl: string | null };

const none: Branding = { themeColor: null, logoUrl: null };

/** The platform's own logo and colour: the sign-in page and the platform administrator. */
export function usePlatformBranding(enabled = true) {
  return useQuery({
    queryKey: ["branding"],
    queryFn: () => unwrap(publicApi.GET("/v1/branding")),
    staleTime: 5 * 60_000,
    enabled,
  });
}

/**
 * The logo and colour to show: a municipality's own when one is given, else the platform's.
 * Also colours the page with it. Until the answer arrives the last colour stays, so nothing flashes.
 */
export function useBranding(municipalityId?: string | null): Branding {
  const municipalities = useMunicipalities();
  const platform = usePlatformBranding(!municipalityId);
  const source = municipalityId ? municipalities : platform;
  const branding = (municipalityId ? municipalities.items.find(item => item.id === municipalityId)?.branding : platform.data) ?? none;
  useBrandColor(branding.themeColor, source.isSuccess);
  return branding;
}
