"use client";

import { useEffect, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApiError } from "@/lib/api/errors";
import { readSession, subscribeSession } from "@/lib/session";

/** Another try only helps when the server or the connection failed, not when it said no. */
const isTemporary = (error: unknown) => error instanceof ApiError && (error.status === 0 || error.status >= 500);

/** Whose staff data the cache holds. Null: nobody is signed in as staff. */
function staffId() {
  const session = readSession();
  return session?.kind === "staff" ? session.staff.id : null;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(() => new QueryClient({
    defaultOptions: { queries: { staleTime: 15_000, retry: (count, error) => isTemporary(error) && count < 2 } },
  }));
  // What one staff member loaded must not be shown to the next person on this tab. "Sign out"
  // empties the cache itself; this also covers a session the API ended (a refused refresh).
  useEffect(() => {
    let owner = staffId();
    return subscribeSession(() => {
      const next = staffId();
      if (next === owner) return;
      owner = next;
      client.removeQueries({ predicate: query => query.queryKey[0] === "staff" || query.queryKey[0] === "admin" });
    });
  }, [client]);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
