import type { Locale } from "@/i18n/config";
import type { LatLng } from "./geo";
import type { IconName } from "@/components/ui/icon";

// Stable keys. Display names live in the dictionaries (`category.*`, `status.*`, ...).
export const categories = ["roads", "waste", "lighting", "water", "spaces", "violations"] as const;
export const statuses = ["reported", "inProgress", "resolved"] as const;
export const priorities = ["high", "medium", "low"] as const;
export const municipalities = ["beirut", "byblos", "jounieh", "tripoli", "sidon"] as const;
export const teams = ["roadMaintenance", "sanitation", "electrical", "water", "publicWorks", "inspection"] as const;

export type Category = (typeof categories)[number];
export type Status = (typeof statuses)[number];
export type Priority = (typeof priorities)[number];
export type Municipality = (typeof municipalities)[number];
export type Team = (typeof teams)[number];

export const categoryIcons: Record<Category, IconName> = {
  roads: "road", waste: "trash", lighting: "bulb", water: "water", spaces: "leaf", violations: "shield",
};

/** The department that normally handles a category when no team has been assigned. */
export const defaultTeam: Record<Category, Team> = {
  roads: "roadMaintenance", waste: "sanitation", lighting: "electrical", water: "water", spaces: "publicWorks", violations: "inspection",
};

/** CSS class names for each status. */
export const statusClass: Record<Status, string> = { reported: "reported", inProgress: "in-progress", resolved: "resolved" };

/** A progress-history entry. System events are translated when rendered; staff notes are free text. */
export type UpdateMessage =
  | { kind: "received" }
  | { kind: "receivedForReview" }
  | { kind: "awaitingReview" }
  | { kind: "reviewed" }
  | { kind: "roadTeamScheduled" }
  | { kind: "electricalChecking" }
  | { kind: "cleanupDone" }
  | { kind: "savedInBrowser" }
  | { kind: "boardMove"; from: Status; to: Status }
  | { kind: "reviewSaved"; status: Status; team?: Team; municipality: Municipality }
  | { kind: "merged"; id: string }
  | { kind: "note"; text: string };

export type Update = { at: string; message: UpdateMessage };

/** Translated copy of the text fields, used by seeded demo issues. */
export type IssueText = { title: string; description: string; location: string };

export type Issue = IssueText & {
  id: string;
  category: Category;
  status: Status;
  municipality: Municipality;
  votes: number;
  /** ISO timestamp. */
  date: string;
  /** Where the reporter placed the issue on the map. Optional. */
  position?: LatLng;
  priority: Priority;
  image?: string;
  afterImage?: string;
  mine?: boolean;
  team?: Team;
  updates: Update[];
  translations?: Partial<Record<Locale, IssueText>>;
};

/** Returns the title/description/location in the requested language, falling back to the original text. */
export function localizedText(issue: Issue, locale: Locale): IssueText {
  return issue.translations?.[locale] ?? issue;
}

export const priorityRank = (priority: Priority) => priorities.indexOf(priority);
export const isOpen = (issue: Issue) => issue.status !== "resolved";
export const isUrgent = (issue: Issue) => issue.priority === "high" && isOpen(issue);

export function isIssue(value: unknown): value is Issue {
  const issue = value as Issue;
  return (
    typeof issue?.id === "string" &&
    Array.isArray(issue.updates) &&
    (categories as readonly string[]).includes(issue.category) &&
    (statuses as readonly string[]).includes(issue.status) &&
    (municipalities as readonly string[]).includes(issue.municipality)
  );
}

/** The last part of "Street, Neighborhood" (Latin or Arabic comma). */
export const neighborhoodOf = (location: string) => location.split(/[,،]/).pop()?.trim() ?? location;

/** Seeded demo issues are the only ones that carry translations and illustrations instead of photos. */
export const isSampleIssue = (issue: Issue) => !issue.image && Boolean(issue.translations);
