import type { Dictionary } from "@/i18n/dictionaries";
import type { Translate } from "@/i18n/provider";
import en from "@/i18n/dictionaries/en.json";

/** Codes the app has a translated message for. `NETWORK` is ours: the API could not be reached. */
export type ErrorCode = keyof Dictionary["error"];

const isKnown = (code: string): code is ErrorCode => code in en.error;

/** A failed API call. Show `errorText(error, t)`, never `message`. */
export class ApiError extends Error {
  readonly code: ErrorCode;

  constructor(code: string, readonly status: number, readonly requestId?: string) {
    super(code);
    this.code = isKnown(code) ? code : "INTERNAL";
  }
}

type ErrorBody = { error?: { code?: string; requestId?: string } };

/** Turns an `openapi-fetch` result into its data, or throws an `ApiError`. */
export async function unwrap<T>(call: Promise<{ data?: T; error?: unknown; response: Response }>): Promise<T> {
  let result;
  try {
    result = await call;
  } catch (cause) {
    if (cause instanceof ApiError) throw cause;
    throw new ApiError("NETWORK", 0);
  }
  if (result.response.ok && result.data !== undefined) return result.data;
  const body = result.error as ErrorBody | undefined;
  throw new ApiError(body?.error?.code ?? "INTERNAL", result.response.status, body?.error?.requestId);
}

export const hasCode = (error: unknown, code: ErrorCode) => error instanceof ApiError && error.code === code;

export function errorText(error: unknown, t: Translate): string {
  return t(`error.${error instanceof ApiError ? error.code : "INTERNAL"}`);
}
