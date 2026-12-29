import type { Dictionary } from "@/i18n/dictionaries";
import type { Translate } from "@/i18n/provider";
import en from "@/i18n/dictionaries/en.json";

/** Codes the app has a translated message for. `NETWORK` is ours: the API could not be reached. */
export type ErrorCode = keyof Dictionary["error"];

const isKnown = (code: string): code is ErrorCode => code in en.error;

/** A more exact reason, when the API gave one: the refused field and why, or why it is forbidden. */
type DetailCode = keyof Dictionary["errorDetail"];
const isDetail = (key: string): key is DetailCode => key in en.errorDetail;

/** A failed API call. Show `errorText(error, t)`, never `message`. */
export class ApiError extends Error {
  readonly code: ErrorCode;

  readonly detail?: DetailCode;

  constructor(code: string, readonly status: number, readonly requestId?: string, details?: ErrorDetails) {
    super(code);
    this.code = isKnown(code) ? code : "INTERNAL";
    const field = details?.fields?.[0];
    const key = field ? `${field.path}_${field.code}` : details?.reason ?? "";
    if (isDetail(key)) this.detail = key;
  }
}

type ErrorDetails = { fields?: { path: string; code: string }[]; reason?: string };
type ErrorBody = { error?: { code?: string; requestId?: string; details?: ErrorDetails } };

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
  throw new ApiError(body?.error?.code ?? "INTERNAL", result.response.status, body?.error?.requestId, body?.error?.details);
}

export const hasCode = (error: unknown, code: ErrorCode) => error instanceof ApiError && error.code === code;

export function errorText(error: unknown, t: Translate): string {
  if (error instanceof ApiError && error.detail) return t(`errorDetail.${error.detail}`);
  return t(`error.${error instanceof ApiError ? error.code : "INTERNAL"}`);
}
