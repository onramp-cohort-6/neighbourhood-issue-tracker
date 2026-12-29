"use client";

import { useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { SetupLinkNotice } from "@/components/ui/setup-link";
import { useMemberActions } from "@/hooks/use-staff-admin";
import { useI18n } from "@/i18n/provider";
import type { FieldRole, Member, SetupLink } from "@/lib/api/types";
import { Failure } from "./failure";

const roles = ["field_officer", "municipality_manager", "viewer"] as const;
type MemberRole = (typeof roles)[number];
type Props = { member?: Member; isSelf: boolean; teams: FieldRole[]; onClose: () => void; onToast: (message: string) => void };

/** Invites a colleague, or changes one. Without `member` it is an invitation. */
export function MemberDialog({ member, isSelf, teams, onClose, onToast }: Props) {
  const { t, pick } = useI18n();
  const { invite, change, newLink } = useMemberActions();
  const [displayName, setDisplayName] = useState(member?.displayName ?? "");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<MemberRole>(member && member.role !== "master_admin" ? member.role : "field_officer");
  const [fieldRoleId, setFieldRoleId] = useState(member?.fieldRoleId ?? "");
  const [active, setActive] = useState(member?.active ?? true);
  const [link, setLink] = useState<SetupLink>();
  // Only field officers belong to a team.
  const team = role === "field_officer" ? fieldRoleId || null : null;

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!member) return invite.mutate({ email: email.trim(), displayName: displayName.trim(), role, fieldRoleId: team }, { onSuccess: result => setLink(result.setupLink) });
    // A manager cannot demote or deactivate themselves, so those are not sent for their own account.
    change.mutate({ accountId: member.id, displayName: displayName.trim(), ...(isSelf ? {} : { role, fieldRoleId: team, active }) }, { onSuccess: () => { onToast(t("team.saved")); onClose(); } });
  }

  return (
    <Dialog title={t(member ? "team.editMember" : "team.invite")} onClose={onClose}>
      <div className="dialog-body">
        {link ? (
          <>
            <SetupLinkNotice link={link}/>
            <button className="button primary" onClick={onClose}>{t("common.done")}</button>
          </>
        ) : (
          <form className="form-stack" onSubmit={submit}>
            <label>{t("team.name")}<input required maxLength={120} value={displayName} onChange={event => setDisplayName(event.target.value)}/></label>
            {member
              ? <p className="muted small" dir="ltr">{member.email}</p>
              : <label>{t("login.email")}<input type="email" dir="ltr" required maxLength={254} value={email} onChange={event => setEmail(event.target.value)}/></label>}
            {!isSelf && (
              <>
                <label>{t("team.role")}
                  <select value={role} onChange={event => setRole(event.target.value as MemberRole)}>
                    {roles.map(item => <option key={item} value={item}>{t(`role.${item}`)}</option>)}
                  </select>
                </label>
                <p className="muted small">{t(`team.roleHelp.${role}`)}</p>
                {role === "field_officer" && (
                  <label>{t("team.team")}
                    <select value={fieldRoleId} onChange={event => setFieldRoleId(event.target.value)}>
                      <option value="">{t("team.noTeam")}</option>
                      {teams.filter(item => item.active || item.id === fieldRoleId).map(item => <option key={item.id} value={item.id}>{pick(item.name)}</option>)}
                    </select>
                  </label>
                )}
                {member && <label className="checkbox-row"><input type="checkbox" checked={active} onChange={event => setActive(event.target.checked)}/><span>{t("team.activeHelp")}</span></label>}
              </>
            )}
            <Failure error={invite.error ?? change.error ?? newLink.error}/>
            <div className="inline-actions">
              <button className="button primary" type="submit" disabled={invite.isPending || change.isPending}>{t(member ? "common.save" : "team.sendInvite")}</button>
              {member && !isSelf && member.active && (
                <button className="button secondary" type="button" disabled={newLink.isPending} onClick={() => newLink.mutate(member.id, { onSuccess: setLink })}>{t("team.newLink")}</button>
              )}
            </div>
          </form>
        )}
      </div>
    </Dialog>
  );
}
