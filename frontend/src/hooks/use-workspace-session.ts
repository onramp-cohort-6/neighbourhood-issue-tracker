"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/i18n/provider";
import { clearSession, destination, readSession, workspaceFor, type DemoSession, type Workspace } from "@/lib/session";

/**
 * Reads the demo session after hydration and redirects to login, or to the
 * role's own workspace, when this route is not the right one. Returns null until authorized.
 */
export function useWorkspaceSession(workspace: Workspace) {
  const router = useRouter();
  const { href } = useI18n();
  const [session, setSession] = useState<DemoSession | null>(null);

  // Session storage only exists in the browser, so it is read after hydration.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    const current = readSession();
    if (!current) { setSession(null); router.replace(href("/login")); return; }
    if (workspaceFor(current.role) !== workspace) { router.replace(href(destination(current.role))); return; }
    setSession(current);
  }, [router, workspace, href]);
  /* eslint-enable react-hooks/set-state-in-effect */

  function signOut() {
    clearSession();
    setSession(null);
    window.location.replace(href("/login"));
  }
  return { session, signOut };
}
