import type { IconName } from "@/components/ui/icon";
import type { Role } from "@/lib/session";

export type View = "overview" | "explore" | "map" | "mine" | "supported" | "municipal" | "team" | "activity" | "digest" | "master" | "municipalities" | "account";

type NavItem = { view: View; icon: IconName };

export function navigationFor(role: Role): NavItem[] {
  const account: NavItem = { view: "account", icon: "lock" };
  if (role === "master_admin") return [{ view: "master", icon: "grid" }, { view: "municipalities", icon: "building" }, account];
  if (role === "municipality_manager") return [{ view: "municipal", icon: "building" }, { view: "team", icon: "people" }, { view: "activity", icon: "clock" }, { view: "digest", icon: "list" }, account];
  if (role === "viewer") return [{ view: "municipal", icon: "building" }, { view: "digest", icon: "list" }, account];
  if (role !== "resident") return [{ view: "municipal", icon: "building" }, account];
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
  if (role === "master_admin" && view === "municipal") return true;
  return navigationFor(role).some(item => item.view === view);
}

const residentViews: View[] = ["overview", "explore", "map", "mine", "supported"];
export const isStaffView = (view: View) => !residentViews.includes(view);
