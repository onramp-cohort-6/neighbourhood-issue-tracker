"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/icon";
import { StatusBadge } from "@/components/resident/status-badge";
import { useI18n } from "@/i18n/provider";
import { matchesSearch } from "@/lib/filtering";
import { defaultTeam, isUrgent, localizedText, priorities, priorityRank, statuses, statusClass, teams, type Issue, type Municipality, type Priority, type Status, type Team } from "@/lib/issues";
import type { Role } from "@/lib/session";
import { WorkCard } from "./work-card";

type Props = {
  issues: Issue[];
  city: Municipality;
  role: Role;
  onSelect: (issue: Issue) => void;
  onMove: (issue: Issue, status: Status) => void;
};

type Mode = "admin" | "officer" | "viewer";
const modeOf = (role: Role): Mode => (role === "admin" ? "admin" : role === "officer" ? "officer" : "viewer");
const departmentOf = (issue: Issue): Team => issue.team ?? defaultTeam[issue.category];

export function MunicipalWorkspace({ issues, city, role, onSelect, onMove }: Props) {
  const { t, locale, formatNumber } = useI18n();
  const mode = modeOf(role);
  const [department, setDepartment] = useState<Team | "all">("all");
  const [query, setQuery] = useState("");
  const [priority, setPriority] = useState<Priority | "all">("all");
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<Status | null>(null);

  const scoped = issues.filter(issue => department === "all" || departmentOf(issue) === department);
  const visible = scoped
    .filter(issue => matchesSearch(issue, query, locale) && (priority === "all" || issue.priority === priority))
    .sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority));
  const inStage = (stage: Status) => visible.filter(issue => issue.status === stage);

  const card = (issue: Issue) => (
    <WorkCard key={issue.id} issue={issue} mode={mode} dragging={dragged === issue.id}
      onSelect={() => onSelect(issue)} onMove={status => onMove(issue, status)}
      onDragStart={event => { event.dataTransfer.setData("text/plain", issue.id); event.dataTransfer.effectAllowed = "move"; setDragged(issue.id); }}
      onDragEnd={() => { setDragged(null); setOver(null); }}/>
  );

  function drop(event: React.DragEvent, stage: Status) {
    event.preventDefault();
    const issue = visible.find(item => item.id === event.dataTransfer.getData("text/plain"));
    if (issue && dragged === issue.id) onMove(issue, stage);
    setDragged(null);
    setOver(null);
  }

  return (
    <section className={`operations operations-${mode}`} aria-label={t("work.workspaceLabel", { role: t(`role.${role}`) })}>
      <header className="operations-heading">
        <div>
          <span className="eyebrow">{t(`work.${mode}.eyebrow`, { city: t(`municipality.${city}`) })}</span>
          <h1>{t(`work.${mode}.title`)}</h1>
          <p>{t(`work.${mode}.text`)}</p>
        </div>
      </header>

      <div className="operations-metrics">
        {statuses.map(stage => (
          <div key={stage}>
            <StatusBadge status={stage}/>
            <strong>{formatNumber(scoped.filter(issue => issue.status === stage).length)}</strong>
            <small>{t(`work.metrics.${stage}`)}</small>
          </div>
        ))}
        <div><span>{t("work.metrics.highPriority")}</span><strong>{formatNumber(scoped.filter(isUrgent).length)}</strong><small>{t("work.metrics.highPriorityCaption")}</small></div>
      </div>

      <div className="operations-toolbar">
        <label>{t("work.department")}
          <select value={department} onChange={event => setDepartment(event.target.value as Team | "all")}>
            <option value="all">{t("work.allDepartments")}</option>
            {teams.map(team => <option key={team} value={team}>{t(`team.${team}`)}</option>)}
          </select>
        </label>
        <label className="operations-search">{t("work.find")}<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder={t("work.findPlaceholder")}/></label>
        <label>{t("work.priority")}
          <select value={priority} onChange={event => setPriority(event.target.value as Priority | "all")}>
            <option value="all">{t("work.allPriorities")}</option>
            {priorities.map(item => <option key={item} value={item}>{t(`priority.${item}`)}</option>)}
          </select>
        </label>
      </div>

      <div className="board-heading">
        <div><h2>{t(`work.${mode}.boardTitle`)}</h2><p>{t(`work.${mode}.boardText`)}</p></div>
        <span>{t("work.reportCount", { count: formatNumber(visible.length) })}</span>
      </div>

      {mode === "admin" && (
        <div className="kanban-board">
          {statuses.map(stage => (
            <section key={stage} aria-label={t("work.columnLabel", { status: t(`status.${stage}`) })} className={`kanban-column ${statusClass[stage]} ${over === stage ? "drop-active" : ""}`}
              onDragOver={event => { if (dragged) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; setOver(stage); } }}
              onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setOver(null); }}
              onDrop={event => drop(event, stage)}>
              <header><h3><i/>{t(`status.${stage}`)}</h3><span>{inStage(stage).length}</span></header>
              <div className="kanban-cards">
                {inStage(stage).map(card)}
                {inStage(stage).length === 0 && <p className="board-empty pre-line">{t("work.emptyColumn", { status: t(`status.${stage}`) })}</p>}
              </div>
            </section>
          ))}
        </div>
      )}

      {mode === "officer" && (
        <div className="field-task-list">
          {statuses.map(stage => (
            <section key={stage}>
              <h3>{t(`status.${stage}`)}<span>{inStage(stage).length}</span></h3>
              <div>{inStage(stage).map(card)}</div>
              {inStage(stage).length === 0 && <p className="board-empty">{t("work.emptyJobs")}</p>}
            </section>
          ))}
        </div>
      )}

      {mode === "viewer" && (
        <div className="viewer-departments">
          {teams.filter(team => department === "all" || team === department).map(team => {
            const reports = visible.filter(issue => departmentOf(issue) === team);
            return (
              <section key={team}>
                <h3>{t(`team.${team}`)}<span>{t("work.reportCount", { count: formatNumber(reports.length) })}</span></h3>
                {reports.map(issue => (
                  <button key={issue.id} onClick={() => onSelect(issue)}>
                    <span><small>{issue.id}</small>{localizedText(issue, locale).title}</span>
                    <StatusBadge status={issue.status}/>
                  </button>
                ))}
                {reports.length === 0 && <p className="board-empty">{t("work.emptyMatching")}</p>}
              </section>
            );
          })}
        </div>
      )}

      <p className="operations-note"><Icon name="lock" size={15}/>{t("work.demoNote")}</p>
    </section>
  );
}
