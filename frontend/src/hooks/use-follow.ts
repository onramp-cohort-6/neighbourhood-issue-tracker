"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { publicApi, staffApi } from "@/lib/api/client";
import { withDevice } from "@/lib/api/device";
import { unwrap } from "@/lib/api/errors";
import type { Locale } from "@/i18n/config";

/** Emails the address when the issue's status changes. The API never says whether it already followed. */
export function useFollow(issueId: string) {
  return useMutation({
    mutationFn: (body: { email: string; locale: Locale }) =>
      withDevice(header => unwrap(publicApi.POST("/v1/issues/{issueId}/followers", { params: { header, path: { issueId } }, body }))),
  });
}

export function useUnsubscribe() {
  return useMutation({ mutationFn: (token: string) => unwrap(publicApi.POST("/v1/followers/unsubscribe", { body: { token } })) });
}

/** A resident's answer to "is it still there?". The new counts replace the ones on the open issue. */
export function useStillThere(issueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (answer: "yes" | "no") =>
      withDevice(header => unwrap(publicApi.POST("/v1/issues/{issueId}/still-there", { params: { header, path: { issueId } }, body: { answer } }))),
    onSuccess: ({ stillThere }) => {
      queryClient.setQueryData(["issues", "detail", issueId], (issue: object | undefined) => issue && { ...issue, stillThere });
    },
  });
}

/** The municipality's weekly summaries, newest first. */
export function useDigests() {
  return useQuery({ queryKey: ["staff", "digests"], queryFn: () => unwrap(staffApi.GET("/v1/staff/digests", { params: { query: { limit: 12 } } })) });
}
