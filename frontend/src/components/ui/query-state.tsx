"use client";

import { useT } from "@/i18n/provider";
import { errorText } from "@/lib/api/errors";
import { EmptyState } from "./empty-state";

type Props = { isPending: boolean; error: unknown; onRetry: () => void };

/** What to show while data loads or after it failed to. Renders nothing once there is data. */
export function QueryState({ isPending, error, onRetry }: Props) {
  const t = useT();
  if (error) {
    return (
      <EmptyState icon="help" title={t("common.loadFailed")} text={errorText(error, t)}>
        <button type="button" className="button secondary" onClick={onRetry}>{t("common.retry")}</button>
      </EmptyState>
    );
  }
  return isPending ? <p className="loading-note" role="status">{t("common.loading")}</p> : null;
}
