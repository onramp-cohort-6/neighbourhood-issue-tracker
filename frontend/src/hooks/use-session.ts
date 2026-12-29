"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useI18n } from "@/i18n/provider";
import { staffApi } from "@/lib/api/client";
import { clearSession, destination, readSession, roleOf, subscribeSession, workspaceFor, type Session, type Workspace } from "@/lib/session";

/** The session, null when signed out, undefined while the server renders. */
export function useSession(): Session | null | undefined {
  return useSyncExternalStore<Session | null | undefined>(subscribeSession, readSession, () => undefined);
}

/**
 * The session for a workspace route. Sends everyone else to the login page or to their own
 * workspace. This only picks the screen: the API checks the role on every call.
 */
export function useWorkspaceSession(workspace: Workspace) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { href } = useI18n();
  const session = useSession();
  const allowed = session && workspaceFor(roleOf(session)) === workspace ? session : null;

  useEffect(() => {
    if (session === undefined || allowed) return;
    router.replace(href(session ? destination(roleOf(session)) : "/login"));
  }, [session, allowed, router, href]);

  function signOut() {
    // The screen does not wait for the API: an unreachable server must not keep anyone signed in.
    const revoked = session?.kind === "staff" ? staffApi.POST("/v1/auth/sign-out").catch(() => undefined) : Promise.resolve();
    void Promise.race([revoked, new Promise(resolve => setTimeout(resolve, 2000))]).then(() => {
      clearSession();
      queryClient.clear();
    });
  }

  return { session: allowed, signOut };
}
