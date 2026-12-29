"use client";

import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApiError } from "@/lib/api/errors";

/** Another try only helps when the server or the connection failed, not when it said no. */
const isTemporary = (error: unknown) => error instanceof ApiError && (error.status === 0 || error.status >= 500);

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(() => new QueryClient({
    defaultOptions: { queries: { staleTime: 15_000, retry: (count, error) => isTemporary(error) && count < 2 } },
  }));
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
