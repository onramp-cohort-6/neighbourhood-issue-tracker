"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { publicApi, staffApi } from "@/lib/api/client";
import { withDevice } from "@/lib/api/device";
import { unwrap } from "@/lib/api/errors";
import type { Locale } from "@/i18n/config";

/**
 * Emails the address when the issue's status changes. The API never says whether it already
 * followed. `confirmationNeeded` in the answer: nothing is sent until the address opened the
 * link of a first email.
 */
export function useFollow(issueId: string) {
  return useMutation({
    mutationFn: (body: { email: string; locale: Locale }) =>
      withDevice(header => unwrap(publicApi.POST("/v1/issues/{issueId}/followers", { params: { header, path: { issueId } }, body }))),
  });
}

/** The link of the confirmation email. An old or used token gets the same answer as a good one. */
export function useConfirmFollow() {
  return useMutation({ mutationFn: (token: string) => unwrap(publicApi.POST("/v1/followers/confirm", { body: { token } })) });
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
