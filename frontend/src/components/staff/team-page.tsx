"use client";

import { useState } from "react";
import { QueryState } from "@/components/ui/query-state";
import { useFieldRoles, useMembers } from "@/hooks/use-staff-issues";
import { useI18n } from "@/i18n/provider";
import type { FieldRole, Member } from "@/lib/api/types";
import { MemberDialog } from "./member-dialog";
import { TeamDialog } from "./team-dialog";

type Props = { cityName: string; selfId: string; onToast: (message: string) => void };
type Open = { kind: "member"; member?: Member } | { kind: "team"; team?: FieldRole } | null;

/** For managers: who works here, and which team gets which kind of issue. */
export function TeamPage({ cityName, selfId, onToast }: Props) {
  const { t, pick, formatNumber } = useI18n();
  const members = useMembers();
  const teams = useFieldRoles();
  const [open, setOpen] = useState<Open>(null);
  const teamList = teams.data?.items ?? [];
  const teamName = (id: string | null) => pick(teamList.find(item => item.id === id)?.name);

  return (
    <section className="operations">
      <header className="operations-heading">
        <div><span className="eyebrow">{t("team.eyebrow", { city: cityName })}</span><h1>{t("team.title")}</h1><p>{t("team.text")}</p></div>
      </header>

      <div className="board-heading">
        <div><h2>{t("team.people")}</h2><p>{t("team.peopleText")}</p></div>
        <button className="button primary" onClick={() => setOpen({ kind: "member" })}>{t("team.invite")}</button>
      </div>
      <QueryState isPending={members.isPending} error={members.error} onRetry={() => void members.refetch()}/>
      {members.data && (
        <div className="panel table-scroll admin-table">
          <table>
            <thead><tr><th>{t("team.name")}</th><th>{t("team.role")}</th><th>{t("team.team")}</th><th>{t("team.state")}</th><th/></tr></thead>
            <tbody>
              {members.data.items.map(member => (
                <tr key={member.id} className={member.active ? "" : "is-inactive"}>
                  <th scope="row"><span className="table-text"><span>{member.displayName}{member.id === selfId && <em> ({t("team.you")})</em>}</span><small dir="ltr">{member.email}</small></span></th>
                  <td>{t(`role.${member.role}`)}</td>
                  <td>{teamName(member.fieldRoleId) || <span className="muted">—</span>}</td>
                  <td><span className={`state-pill ${member.active ? "on" : "off"}`}>{t(member.active ? "team.active" : "team.inactive")}</span></td>
                  <td><button className="text-button" onClick={() => setOpen({ kind: "member", member })}>{t("common.edit")}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="board-heading">
        <div><h2>{t("team.teams")}</h2><p>{t("team.teamsText")}</p></div>
        <button className="button primary" onClick={() => setOpen({ kind: "team" })}>{t("team.addTeam")}</button>
      </div>
      <QueryState isPending={teams.isPending} error={teams.error} onRetry={() => void teams.refetch()}/>
      {teams.data && teamList.length === 0 && <p className="board-empty">{t("team.noTeams")}</p>}
      <div className="team-grid">
        {teamList.map(team => (
          <article key={team.id} className={`panel team-card ${team.active ? "" : "is-inactive"}`}>
            <header>
              <h3>{pick(team.name)}</h3>
              <span className={`state-pill ${team.active ? "on" : "off"}`}>{t(team.active ? "team.active" : "team.inactive")}</span>
            </header>
            <p>{pick(team.description)}</p>
            <p className="hazards">{team.categories.map(category => <span key={category} className="category-tag">{t(`category.${category}`)}</span>)}</p>
            <footer>
              <small>{t("team.memberCount", { count: formatNumber(team.memberCount) })}</small>
              <button className="text-button" onClick={() => setOpen({ kind: "team", team })}>{t("common.edit")}</button>
            </footer>
          </article>
        ))}
      </div>

      {open?.kind === "member" && <MemberDialog member={open.member} isSelf={open.member?.id === selfId} teams={teamList} onClose={() => setOpen(null)} onToast={onToast}/>}
      {open?.kind === "team" && <TeamDialog team={open.team} onClose={() => setOpen(null)} onToast={onToast}/>}
    </section>
  );
}
