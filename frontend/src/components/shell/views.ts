import type { IconName } from "@/components/ui/icon";
import type { Role } from "@/lib/session";

export type View =
  | "overview" | "explore" | "map" | "mine" | "supported"
  | "municipal" | "team" | "activity" | "digest" | "areas" | "settings"
  | "master" | "municipalities" | "account";

type NavItem = { view: View; icon: IconName };

export function navigationFor(role: Role): NavItem[] {
  const account: NavItem = { view: "account", icon: "lock" };
  const settings: NavItem = { view: "settings", icon: "settings" };
  if (role === "master_admin") return [{ view: "master", icon: "grid" }, { view: "municipalities", icon: "building" }, settings, account];
  if (role === "municipality_manager") {
    return [
      { view: "municipal", icon: "list" }, { view: "team", icon: "people" }, { view: "activity", icon: "clock" }, { view: "digest", icon: "chart" },
      { view: "areas", icon: "map" }, settings, account,
    ];
  }
  if (role === "viewer") return [{ view: "municipal", icon: "list" }, { view: "digest", icon: "chart" }, account];
  if (role !== "resident") return [{ view: "municipal", icon: "list" }, account];
  return [
    { view: "overview", icon: "home" }, { view: "explore", icon: "search" }, { view: "map", icon: "map" },
    { view: "mine", icon: "list" }, { view: "supported", icon: "heart" },
  ];
}

/** The bar at the bottom of a phone screen: at most five places. Residents get "Report" in the middle. */
export function bottomNavigationFor(role: Role): NavItem[] {
  const items = navigationFor(role);
  if (role === "resident") return items.filter(item => item.view !== "supported");
  return items.slice(0, 5);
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
