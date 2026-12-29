import type { IconName } from "@/components/ui/icon";
import type { Role } from "@/lib/session";

export type View = "overview" | "explore" | "map" | "mine" | "supported" | "municipal" | "master";

type NavItem = { view: View; icon: IconName };

export function navigationFor(role: Role): NavItem[] {
  if (role === "master_admin") return [{ view: "master", icon: "grid" }];
  if (role !== "resident") return [{ view: "municipal", icon: "building" }];
  return [
    { view: "overview", icon: "grid" }, { view: "explore", icon: "list" }, { view: "map", icon: "map" },
    { view: "mine", icon: "pin" }, { view: "supported", icon: "heart" },
  ];
}

export function homeViewFor(role: Role): View {
  return navigationFor(role)[0].view;
}

/** Whether a role may open a view. Masters can also inspect a municipal workspace (read-only). */
export function canOpen(role: Role, view: View): boolean {
  if (role === "master_admin") return view === "master" || view === "municipal";
  if (role !== "resident") return view === "municipal";
  return view !== "municipal" && view !== "master";
}

export const isStaffView = (view: View) => view === "municipal" || view === "master";
