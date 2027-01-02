import type { IconName } from "@/components/ui/icon";
import type { Category, Hazard, Severity, Status } from "./api/types";

// Keys come from the API. Display names live in the dictionaries (`category.*`, `status.*`, ...).
export const categories = [
  "pothole", "road_damage", "sidewalk", "traffic_sign", "streetlight", "garbage",
  "water_leak", "sewage", "fallen_tree", "graffiti", "stray_animals", "other",
] as const satisfies readonly Category[];
export const severities = ["critical", "high", "medium", "low"] as const satisfies readonly Severity[];
/** What can make an issue dangerous. The first four can kill: each lifts the issue near the top by itself. */
export const hazards = [
  "traffic_hazard", "electrical", "fire_risk", "structural", "pedestrian_hazard", "flooding", "health_sanitation", "blocked_access",
] as const satisfies readonly Hazard[];

/** What residents can see. Rejected, duplicate and unfixable issues are not public. */
export const publicStatuses = ["reported", "acknowledged", "in_progress", "resolved"] as const satisfies readonly Status[];
export type PublicStatus = (typeof publicStatuses)[number];

/** The three columns of the board, and the issues that ended without a repair. */
export const stages = ["reported", "inProgress", "resolved"] as const;
export type Stage = (typeof stages)[number];
export const stageStatuses: Record<Stage | "closed", Status[]> = {
  reported: ["reported"],
  inProgress: ["acknowledged", "in_progress"],
  resolved: ["resolved"],
  closed: ["rejected", "duplicate", "cant_fix"],
};

/** CSS class names. */
export const stageClass: Record<Stage, string> = { reported: "reported", inProgress: "in-progress", resolved: "resolved" };
export const statusClass: Record<Status, string> = {
  reported: "reported", acknowledged: "in-progress", in_progress: "in-progress", resolved: "resolved",
  rejected: "closed", duplicate: "closed", cant_fix: "closed",
};

export const categoryIcons: Record<Category, IconName> = {
  pothole: "road", road_damage: "road", sidewalk: "road", traffic_sign: "road", streetlight: "bulb", garbage: "trash",
  water_leak: "water", sewage: "water", fallen_tree: "leaf", graffiti: "building", stray_animals: "heart", other: "help",
};

/** The API does not count the first reporter among the supporters. The app does. */
export const supportersOf = (issue: { upvoteCount: number }) => issue.upvoteCount + 1;
