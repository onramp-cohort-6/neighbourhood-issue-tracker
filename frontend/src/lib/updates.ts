import type { Translate } from "@/i18n/provider";
import type { UpdateMessage } from "./issues";

/** Turns a progress-history entry into text in the active language. */
export function updateText(message: UpdateMessage, t: Translate): string {
  switch (message.kind) {
    case "note": return message.text;
    case "boardMove": return t("update.boardMove", { from: t(`status.${message.from}`), to: t(`status.${message.to}`) });
    case "merged": return t("update.merged", { id: message.id });
    case "reviewSaved": return t(message.team ? "update.reviewSaved" : "update.reviewSavedUnassigned", {
      status: t(`status.${message.status}`),
      team: message.team ? t(`team.${message.team}`) : "",
      municipality: t(`municipality.${message.municipality}`),
    });
    default: return t(`update.${message.kind}`);
  }
}
