"use client";

import { useCallback, useEffect, useState } from "react";
import { type Issue, type Status, type UpdateMessage } from "@/lib/issues";
import { seedIssues } from "@/lib/seed-issues";
import { loadState, saveState } from "@/lib/storage";

export const DAILY_REPORT_LIMIT = 10;

const sameDay = (iso: string) => new Date(iso).toDateString() === new Date().toDateString();
const entry = (message: UpdateMessage) => ({ at: new Date().toISOString(), message });

/** Issues, supports and email preference, persisted to localStorage. */
export function useIssueStore() {
  const [issues, setIssues] = useState<Issue[]>(seedIssues);
  const [supported, setSupported] = useState<string[]>([]);
  const [email, setEmail] = useState("");
  const [subscribed, setSubscribed] = useState(false);
  const [ready, setReady] = useState(false);
  const [saveWarning, setSaveWarning] = useState(false);

  // Hydrate from the browser-only store after server rendering.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    const stored = loadState();
    if (stored) {
      setIssues(stored.issues);
      setSupported(stored.supported);
      setEmail(stored.email);
      setSubscribed(stored.subscribed);
    }
    setReady(true);
  }, []);
  useEffect(() => {
    if (ready) setSaveWarning(!saveState({ issues, supported, email, subscribed }));
  }, [issues, supported, email, subscribed, ready]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const toggleSupport = useCallback((id: string) => {
    const exists = supported.includes(id);
    setSupported(previous => (exists ? previous.filter(item => item !== id) : [...previous, id]));
    setIssues(previous => previous.map(issue => (issue.id === id ? { ...issue, votes: Math.max(0, issue.votes + (exists ? -1 : 1)) } : issue)));
  }, [supported]);

  const addSupport = useCallback((id: string) => { if (!supported.includes(id)) toggleSupport(id); }, [supported, toggleSupport]);

  /** Returns false when the local daily limit has been reached. */
  const addReport = useCallback((issue: Issue) => {
    if (issues.filter(item => item.mine && sameDay(item.date)).length >= DAILY_REPORT_LIMIT) return false;
    setIssues(previous => [issue, ...previous]);
    setSupported(previous => [...previous, issue.id]);
    return true;
  }, [issues]);

  const updateIssue = useCallback((updated: Issue) => setIssues(previous => previous.map(item => (item.id === updated.id ? updated : item))), []);

  const moveIssue = useCallback((issue: Issue, to: Status) => {
    setIssues(previous => previous.map(item => (item.id === issue.id
      ? { ...item, status: to, updates: [...item.updates, entry({ kind: "boardMove", from: item.status, to })] }
      : item)));
  }, []);

  /** Removes `source` and folds its support and history into `targetId`. */
  const mergeInto = useCallback((source: Issue, targetId: string) => {
    const supportedBoth = supported.includes(source.id) && supported.includes(targetId);
    setIssues(previous => previous.filter(issue => issue.id !== source.id).map(issue => (issue.id === targetId
      ? { ...issue, mine: issue.mine || source.mine, votes: issue.votes + source.votes - (supportedBoth ? 1 : 0), updates: [...issue.updates, entry({ kind: "merged", id: source.id })] }
      : issue)));
    setSupported(previous => (previous.includes(source.id) ? Array.from(new Set([...previous.filter(id => id !== source.id), targetId])) : previous));
  }, [supported]);

  const saveEmail = (value: string) => { setEmail(value); setSubscribed(false); };
  const clearEmailPreference = () => { setSubscribed(false); setEmail(""); };

  return {
    issues, supported, email, subscribed, saveWarning,
    toggleSupport, addSupport, addReport, updateIssue, moveIssue, mergeInto,
    saveEmail, confirmSubscription: () => setSubscribed(true), clearEmailPreference,
  };
}
