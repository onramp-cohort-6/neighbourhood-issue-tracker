"use client";

import { useT } from "@/i18n/provider";
import { errorText } from "@/lib/api/errors";

/** The translated reason a save failed, or nothing. */
export function Failure({ error }: { error: unknown }) {
  const t = useT();
  return error ? <p className="form-error" role="alert">{errorText(error, t)}</p> : null;
}
