import createClient from "openapi-fetch";
import { clearSession, readSession, writeSession, type StaffSession } from "@/lib/session";
import { ApiError, unwrap } from "./errors";
import type { paths } from "./schema";

const options = {
  baseUrl: process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000",
  // The API takes lists as one value: ?status=reported,resolved
  querySerializer: { array: { style: "form", explode: false } },
} as const;

/** Photo links start with `/v1/media`: they belong to the API, not to this site. */
export const mediaUrl = (link: string) => new URL(link, options.baseUrl).href;

/** For routes that need no sign-in, and for residents (see `withDevice`). */
export const publicApi = createClient<paths>(options);

let refreshing: Promise<string | null> | null = null;

/** False once the person signed out, or in again, since `session` was read. */
function isStillStored(session: StaffSession) {
  const stored = readSession();
  return stored?.kind === "staff" && stored.refreshToken === session.refreshToken;
}

/** Trades the refresh token for a new pair. Null when the session has ended. */
async function refresh(): Promise<string | null> {
  const session = readSession();
  if (session?.kind !== "staff") return null;
  try {
    const tokens = await unwrap(publicApi.POST("/v1/auth/refresh", { body: { refreshToken: session.refreshToken } }));
    // The answer can arrive after a sign-out: it must not sign the person back in. The call
    // that waited for it still gets the new token, so a sign-out reaches the API all the same.
    if (isStillStored(session)) writeSession({ ...session, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken });
    return tokens.accessToken;
  } catch (error) {
    // Only an answer from the API ends the session. A lost connection must not sign anyone out.
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
    if (isStillStored(session)) clearSession();
    return null;
  }
}

/**
 * A refresh token works once, and using it twice ends the session. Calls that find an expired
 * token at the same moment therefore share one refresh.
 */
function refreshOnce() {
  refreshing ??= refresh().finally(() => { refreshing = null; });
  return refreshing;
}

async function fetchAsStaff(request: Request): Promise<Response> {
  const session = readSession();
  const token = session?.kind === "staff" ? session.accessToken : "";
  const retry = request.clone();
  request.headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(request);
  if (response.status !== 401) return response;

  // Another call may have refreshed while this one was on its way.
  const current = readSession();
  const latest = current?.kind === "staff" && current.accessToken !== token ? current.accessToken : await refreshOnce();
  if (!latest) return response;
  retry.headers.set("Authorization", `Bearer ${latest}`);
  return fetch(retry);
}

/** For signed-in staff: adds the access token and renews it when it has expired. */
export const staffApi = createClient<paths>({ ...options, fetch: fetchAsStaff });

/** Sends a form with files. `openapi-fetch` would otherwise turn the body into JSON. */
export const asMultipart = (form: FormData) => ({
  body: form as never, // The generated types describe the fields, not the form that carries them.
  bodySerializer: (body: unknown) => body as FormData,
});
