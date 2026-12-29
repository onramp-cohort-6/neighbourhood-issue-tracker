import { describe, expect, it } from "vitest";
import { ApiError, errorText, hasCode, unwrap } from "./errors";

const t = (key: string) => key;
const answer = (status: number, body: unknown) => Promise.resolve({ error: body, response: new Response(null, { status }) });

describe("unwrap", () => {
  it("returns the data of a successful call", async () => {
    await expect(unwrap(Promise.resolve({ data: { id: 1 }, response: new Response(null, { status: 200 }) }))).resolves.toEqual({ id: 1 });
  });

  it("turns the API's error into its code", async () => {
    const error = (await unwrap(answer(409, { error: { code: "VERSION_CONFLICT", requestId: "req_1" } })).catch(caught => caught)) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(hasCode(error, "VERSION_CONFLICT")).toBe(true);
    expect(error.requestId).toBe("req_1");
  });

  it("reports an unreachable server as NETWORK, not as a crash", async () => {
    const error = await unwrap(Promise.reject(new TypeError("fetch failed"))).catch(caught => caught);
    expect(hasCode(error, "NETWORK")).toBe(true);
  });

  it("treats a code it has no text for as INTERNAL", async () => {
    const error = await unwrap(answer(500, { error: { code: "SOMETHING_NEW" } })).catch(caught => caught);
    expect(errorText(error, t)).toBe("error.INTERNAL");
  });
});

describe("errorText", () => {
  it("names the refused field when the API says which one", () => {
    const error = new ApiError("VALIDATION_FAILED", 400, undefined, { fields: [{ path: "email", code: "ALREADY_EXISTS" }] });
    expect(errorText(error, t)).toBe("errorDetail.email_ALREADY_EXISTS");
  });

  it("gives the reason something is forbidden", () => {
    expect(errorText(new ApiError("FORBIDDEN", 403, undefined, { reason: "LAST_MANAGER" }), t)).toBe("errorDetail.LAST_MANAGER");
  });

  it("falls back to the code for a field it has no text for", () => {
    const error = new ApiError("VALIDATION_FAILED", 400, undefined, { fields: [{ path: "lat", code: "TOO_BIG" }] });
    expect(errorText(error, t)).toBe("error.VALIDATION_FAILED");
  });

  it("shows something for an error that is not from the API", () => {
    expect(errorText(new Error("boom"), t)).toBe("error.INTERNAL");
  });
});
