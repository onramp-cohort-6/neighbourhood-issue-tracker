"use client";

import { Icon } from "@/components/ui/icon";
import { useFieldRoles, useMembers } from "@/hooks/use-staff-issues";
import { hasLocale } from "@/i18n/config";
import { useI18n } from "@/i18n/provider";
import type { StaffIssueDetail } from "@/lib/api/types";

type Entry = StaffIssueDetail["history"][number];

/** What the AI can answer about two reports, and about the photos of a repair. */
const verdicts = ["same", "different", "unsure", "resolved", "partly_resolved", "not_resolved", "different_place", "cannot_tell"] as const;
const isVerdict = (value: string | null): value is (typeof verdicts)[number] => (verdicts as readonly (string | null)[]).includes(value);

/**
 * Everything that happened to an issue, newest first: what was decided, by whom, and for the
 * automatic steps whether the AI or a fixed rule decided. Managers also get what the AI said.
 */
export function History({ issue, manager }: { issue: StaffIssueDetail; manager: boolean }) {
  const { t, pick, formatDateTime, formatNumber } = useI18n();
  const teams = useFieldRoles().data?.items ?? [];
  // Only managers may list the staff. The others read "Staff" instead of a name.
  const members = useMembers(manager).data?.items ?? [];
  const languages = (codes: string[]) => codes.map(code => (hasLocale(code) ? t(`language.${code}`) : code)).join(", ");

  function what(entry: Entry): string {
    if (entry.type === "status_changed") return entry.toStatus ? t("history.status_changed", { status: t(`status.${entry.toStatus}`) }) : t("history.classified");
    // Staff may have confirmed the classification as it was, or changed the priority or the dangers alone: the API records the category either way.
    if (entry.type === "classified" && entry.category) return t(entry.actorType === "staff" ? "history.reclassified" : "history.classifiedAs", { category: t(`category.${entry.category}`) });
    const team = entry.type === "assigned" && pick(teams.find(item => item.id === entry.fieldRoleId)?.name);
    // Staff may have changed the person alone, and the API records the team either way: only the system routes.
    if (team) return t(entry.actorType === "staff" ? "history.assignedTeam" : "history.routedTo", { team });
    if (entry.type === "edited" && entry.edited) {
      const { title, description } = entry.edited;
      const parts = [
        title.length > 0 && t("history.editedTitle", { languages: languages(title) }),
        description.length > 0 && t("history.editedDescription", { languages: languages(description) }),
      ].filter(Boolean);
      if (parts.length > 0) return parts.join(" ");
    }
    return t(`history.${entry.type}`);
  }

  function who(entry: Entry): string {
    const name = entry.actorType === "staff" && members.find(member => member.id === entry.actorId)?.displayName;
    return [name || t(`actor.${entry.actorType}`), entry.matchedBy && t(`history.decidedBy.${entry.matchedBy}`)].filter(Boolean).join(" · ");
  }

  function aiSaid({ ai }: Entry): string {
    if (!ai) return "";
    return [
      ai.confidence !== null && t("history.aiConfidence", { percent: formatNumber(Math.round(ai.confidence * 100)) }),
      isVerdict(ai.verdict) && t("history.aiVerdict", { verdict: t(`history.verdict.${ai.verdict}`) }),
      ai.model && t("history.aiModel", { model: ai.model, version: ai.promptVersion ?? "—" }),
    ].filter(Boolean).join(" · ");
  }

  return (
    <>
      <h3 className="timeline-heading">{t("detail.timeline")}</h3>
      <div className="timeline">
        {issue.history.map(entry => (
          <div className="timeline-item" key={entry.id}>
            <span><Icon name={entry.toStatus === "resolved" ? "check" : "circle"} size={15}/></span>
            <div>
              <p>{what(entry)}{entry.reason && ` ${t(`reason.${entry.reason}`)}`}</p>
              {entry.note && <p className="staff-note">{entry.note}</p>}
              {aiSaid(entry) && <p className="ai-note"><Icon name="spark" size={14}/><span dir="auto">{aiSaid(entry)}</span></p>}
              <small>{who(entry)} · {formatDateTime(entry.at)}</small>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
