"use client";

import { useState } from "react";
import { LoadMore } from "@/components/ui/load-more";
import { QueryState } from "@/components/ui/query-state";
import { useAreas } from "@/hooks/use-areas";
import { useAuditLog, type AuditFilters } from "@/hooks/use-staff-admin";
import { useFieldRoles, useMembers } from "@/hooks/use-staff-issues";
import { useI18n } from "@/i18n/provider";
import type { DictionaryKey } from "@/i18n/dictionaries";
import type { AuditAction, AuditEntry, LocalizedText, Status } from "@/lib/api/types";

const actions = [
  "issue.status_changed", "issue.assigned", "issue.classified", "issue.edited", "issue.merged", "issue.transferred_out", "issue.transferred_in",
  "staff.invited", "staff.updated", "staff.setup_link_sent", "staff.signed_in", "staff.password_set", "staff.password_changed",
  "field_role.created", "field_role.updated", "area.created", "area.updated", "area.deleted",
] as const satisfies readonly AuditAction[];
const targetTypes = ["issue", "staff", "field_role", "area"] as const;

/** Dictionary keys cannot hold a dot. */
const actionKey = (action: AuditAction) => `audit.actions.${action.replace(".", "_")}` as DictionaryKey;

type Props = { cityName: string; onSelect: (issueId: string) => void };

/** For managers: who did what, newest first. Entries are never changed or removed. */
export function AuditLog({ cityName, onSelect }: Props) {
  const { t, pick, formatDateTime } = useI18n();
  const [filters, setFilters] = useState<AuditFilters>({});
  const log = useAuditLog(filters);
  const members = useMembers().data?.items ?? [];
  const teams = useFieldRoles().data?.items ?? [];
  const areas = useAreas().data?.items ?? [];
  const entries = log.data?.pages.flatMap(page => page.items) ?? [];

  function target(entry: AuditEntry) {
    const { type, id } = entry.target;
    if (type === "issue") {
      const refCode = typeof entry.data.refCode === "string" ? entry.data.refCode : t("audit.openIssue");
      return <button className="text-button" dir="ltr" onClick={() => onSelect(id)}>{refCode}</button>;
    }
    if (type === "staff") return members.find(member => member.id === id)?.displayName ?? t("audit.targets.staff");
    // A removed area is no longer in the list: the entry of its removal kept the name it had.
    // Without a name, only that entry is known to be about a removed area: the list may just not be loaded yet.
    if (type === "area") return pick(areas.find(area => area.id === id)?.name) || pick(entry.data.name as LocalizedText | undefined) || t(entry.action === "area.deleted" ? "audit.removedArea" : "audit.targets.area");
    return pick(teams.find(team => team.id === id)?.name) || t("audit.targets.field_role");
  }

  function detail({ data }: AuditEntry) {
    const status = (value: unknown) => (typeof value === "string" ? t(`status.${value as Status}`) : "");
    if (data.fromStatus && data.toStatus) return `${status(data.fromStatus)} → ${status(data.toStatus)}`;
    return "";
  }

  return (
    <section className="operations">
      <header className="operations-heading">
        <div><span className="eyebrow">{t("audit.eyebrow", { city: cityName })}</span><h1>{t("audit.title")}</h1><p>{t("audit.text")}</p></div>
      </header>
      <div className="operations-toolbar">
        <label>{t("audit.about")}
          <select value={filters.targetType ?? ""} onChange={event => setFilters({ targetType: (event.target.value || undefined) as AuditFilters["targetType"] })}>
            <option value="">{t("audit.everything")}</option>
            {targetTypes.map(type => <option key={type} value={type}>{t(`audit.targets.${type}`)}</option>)}
          </select>
        </label>
        <label>{t("audit.action")}
          <select value={filters.action ?? ""} onChange={event => setFilters({ ...filters, action: (event.target.value || undefined) as AuditAction | undefined })}>
            <option value="">{t("audit.anyAction")}</option>
            {actions.filter(action => !filters.targetType || action.startsWith(`${filters.targetType}.`)).map(action => <option key={action} value={action}>{t(actionKey(action))}</option>)}
          </select>
        </label>
      </div>
      <QueryState isPending={log.isPending} error={log.error} onRetry={() => void log.refetch()}/>
      {log.data && (
        <div className="panel table-scroll admin-table">
          <table>
            <thead><tr><th>{t("audit.when")}</th><th>{t("audit.who")}</th><th>{t("audit.what")}</th><th>{t("audit.target")}</th></tr></thead>
            <tbody>
              {entries.map(entry => (
                <tr key={entry.id}>
                  <td>{formatDateTime(entry.at)}</td>
                  <td>{entry.actor.displayName ?? t("audit.formerColleague")}</td>
                  <td><span className="table-text"><span>{t(actionKey(entry.action))}</span>{detail(entry) && <small>{detail(entry)}</small>}</span></td>
                  <td>{target(entry)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {entries.length === 0 && <p className="board-empty">{t("audit.empty")}</p>}
        </div>
      )}
      <LoadMore query={log}/>
    </section>
  );
}
