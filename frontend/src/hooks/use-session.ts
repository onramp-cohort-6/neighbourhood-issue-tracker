"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useI18n } from "@/i18n/provider";
import { publicApi, staffApi } from "@/lib/api/client";
import { clearSession, destination, readSession, roleOf, subscribeSession, workspaceFor, writeSession, type Session, type Workspace } from "@/lib/session";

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
  // The link in the address has done its work once the page was open: signing out must not follow it again.
  const opened = useRef(false);

  useEffect(() => {
    if (session === undefined) return;
    if (allowed) {
      opened.current = true;
      return;
    }
    // A link to one issue (from an email) opens it for a visitor who has not chosen a municipality yet.
    const linked = !opened.current && !session && workspace === "resident" ? new URLSearchParams(window.location.search).get("issue") : null;
    if (linked) {
      void publicApi.GET("/v1/issues/{issueId}", { params: { path: { issueId: linked } } })
        .then(({ data }) => (data ? writeSession({ kind: "resident", municipalityId: data.municipalityId }) : router.replace(href("/login"))))
        .catch(() => router.replace(href("/login")));
      return;
    }
    router.replace(href(session ? destination(roleOf(session)) : "/login"));
  }, [session, allowed, workspace, router, href]);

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
