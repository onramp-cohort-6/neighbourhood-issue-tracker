"use client";

import { useSyncExternalStore } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { publicApi } from "@/lib/api/client";
import { withDevice } from "@/lib/api/device";
import { unwrap } from "@/lib/api/errors";

/** The API cannot say which issues a device supports, so the browser remembers them. */
const storageKey = "baladi-supported";
const none: string[] = [];
const listeners = new Set<() => void>();
let supported: string[] | null = null;

function read(): string[] {
  if (supported) return supported;
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    supported = Array.isArray(saved) ? saved.filter(id => typeof id === "string") : [];
  } catch {
    supported = [];
  }
  return supported;
}

function write(next: string[]) {
  supported = next;
  try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Remembered until the page closes. */ }
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Sets the new count wherever the issue appears in cached data. */
function withCount(data: unknown, id: string, upvoteCount: number): unknown {
  if (Array.isArray(data)) return data.map(item => withCount(item, id, upvoteCount));
  if (typeof data !== "object" || data === null) return data;
  if ("id" in data && data.id === id && "upvoteCount" in data) return { ...data, upvoteCount };
  return Object.fromEntries(Object.entries(data).map(([key, value]) => [key, withCount(value, id, upvoteCount)]));
}

export function useSupport({ onError }: { onError?: (error: Error) => void } = {}) {
  const queryClient = useQueryClient();
  const ids = useSyncExternalStore(subscribe, read, () => none);
  const { mutate, isPending } = useMutation({
    mutationFn: ({ issueId, on }: { issueId: string; on: boolean }) => withDevice<{ upvoteCount: number }>(header => {
      const request = { params: { header, path: { issueId } } };
      return on ? unwrap(publicApi.POST("/v1/issues/{issueId}/support", request)) : unwrap(publicApi.DELETE("/v1/issues/{issueId}/support", request));
    }),
    onSuccess: ({ upvoteCount }, { issueId, on }) => {
      write(on ? [issueId, ...read().filter(id => id !== issueId)] : read().filter(id => id !== issueId));
      queryClient.setQueriesData({ queryKey: ["issues"] }, data => withCount(data, issueId, upvoteCount));
    },
    onError,
  });
  return {
    ids,
    has: (issueId: string) => ids.includes(issueId),
    toggle: (issueId: string) => { if (!isPending) mutate({ issueId, on: !read().includes(issueId) }); },
    add: (issueId: string) => { if (!read().includes(issueId)) mutate({ issueId, on: true }); },
  };
}
