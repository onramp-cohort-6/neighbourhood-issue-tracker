import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearSession, readSession, writeSession, type StaffSession } from "@/lib/session";

// Before the client is loaded: it keeps the `fetch` it finds.
const { store, fetchMock } = vi.hoisted(() => {
  const store = new Map<string, string>();
  const fetchMock = vi.fn<(request: Request) => Promise<Response>>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  });
  vi.stubGlobal("fetch", fetchMock);
  return { store, fetchMock };
});

import { staffApi } from "./client";

const session = (name: string): StaffSession => ({
  kind: "staff",
  accessToken: `access-${name}`,
  refreshToken: `refresh-${name}`,
  staff: { id: `acc_${name}`, email: `${name}@example.test`, displayName: name, role: "municipality_manager", municipalityId: "mun_demo" },
});
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const refused = () => json(401, { error: { code: "UNAUTHENTICATED" } });

/** Answers every call but the refresh, which waits until the test lets it through. */
function api(refresh: () => Response) {
  let release = () => {};
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const tokens: (string | null)[] = [];
  fetchMock.mockImplementation(async request => {
    if (request.url.endsWith("/v1/auth/refresh")) {
      await waiting;
      return refresh();
    }
    tokens.push(request.headers.get("Authorization"));
    return request.headers.get("Authorization") === "Bearer access-new" ? new Response(null, { status: 204 }) : refused();
  });
  return { release, tokens };
}
const renewed = () => json(200, { accessToken: "access-new", refreshToken: "refresh-new" });
const refreshStarted = () => vi.waitFor(() => expect(fetchMock.mock.calls.some(([request]) => request.url.endsWith("/v1/auth/refresh"))).toBe(true));

beforeEach(() => {
  store.clear();
  fetchMock.mockReset();
});

describe("an expired access token", () => {
  it("is renewed once, stored, and the call is sent again", async () => {
    writeSession(session("old"));
    const { release, tokens } = api(renewed);
    release();
    const { response } = await staffApi.POST("/v1/auth/sign-out");
    expect(response.status).toBe(204);
    expect(tokens).toEqual(["Bearer access-old", "Bearer access-new"]);
    expect(readSession()).toMatchObject({ accessToken: "access-new", refreshToken: "refresh-new" });
  });

  it("does not sign the person back in when they signed out while it was renewed", async () => {
    writeSession(session("old"));
    const { release, tokens } = api(renewed);
    const call = staffApi.POST("/v1/auth/sign-out");
    await refreshStarted();
    clearSession();
    release();
    // The sign-out itself still reaches the API with the new token.
    expect((await call).response.status).toBe(204);
    expect(tokens.at(-1)).toBe("Bearer access-new");
    expect(readSession()).toBeNull();
  });

  it("leaves the next person's session alone when the renewal is refused", async () => {
    writeSession(session("old"));
    const { release } = api(refused);
    const call = staffApi.POST("/v1/auth/sign-out");
    await refreshStarted();
    writeSession(session("next"));
    release();
    expect((await call).response.status).toBe(401);
    expect(readSession()).toMatchObject({ refreshToken: "refresh-next" });
  });

  it("ends the session when the renewal is refused", async () => {
    writeSession(session("old"));
    const { release } = api(refused);
    release();
    expect((await staffApi.POST("/v1/auth/sign-out")).response.status).toBe(401);
    expect(readSession()).toBeNull();
  });
});
