"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { StatusBadge } from "@/components/resident/status-badge";
import { Icon } from "@/components/ui/icon";
import { LoadMore } from "@/components/ui/load-more";
import { QueryState } from "@/components/ui/query-state";
import { useAreas } from "@/hooks/use-areas";
import { useDebounced } from "@/hooks/use-debounced";
import { useBoardColumn, useDashboardSummary, useFieldRoles, type BoardFilters } from "@/hooks/use-staff-issues";
import { useI18n } from "@/i18n/provider";
import { staffApi } from "@/lib/api/client";
import { errorText, unwrap } from "@/lib/api/errors";
import type { Severity, StaffIssue, StaffRole, Status } from "@/lib/api/types";
import { severities, stageClass, stages, stageStatuses, type Stage } from "@/lib/issues";
import { BoardFigures, RecentActivity } from "./board-figures";
import { WorkCard } from "./work-card";

type Props = { cityName: string; role: StaffRole; onSelect: (issueId: string) => void; onToast: (message: string) => void };

/** What a card can do from the board. Closing without a repair needs a reason, so that is done in the issue. */
const moves: Partial<Record<Status, Status[]>> = {
  reported: ["acknowledged"],
  acknowledged: ["in_progress"],
  in_progress: ["resolved"],
  resolved: ["in_progress"],
};

export function MunicipalWorkspace({ cityName, role, onSelect, onToast }: Props) {
  const { t, pick, formatNumber } = useI18n();
  const queryClient = useQueryClient();
  const mode = role === "municipality_manager" ? "manager" : role === "field_officer" ? "officer" : "viewer";
  const [fieldRoleId, setFieldRoleId] = useState("");
  const [chosenArea, setAreaId] = useState("");
  const areas = useAreas().data?.items ?? [];
  // An area a colleague removed meanwhile is no filter any more: the board would stay empty, with nothing left to clear.
  const areaId = areas.some(item => item.id === chosenArea) ? chosenArea : "";
  const [severity, setSeverity] = useState<Severity | "">("");
  const [text, setText] = useState("");
  const [needsReview, setNeedsReview] = useState(false);
  const [assignedToMe, setAssignedToMe] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  const [dragged, setDragged] = useState<StaffIssue | null>(null);
  const [over, setOver] = useState<Stage | null>(null);

  const search = useDebounced(text.trim());
  const filters: BoardFilters = { fieldRoleId: fieldRoleId || undefined, areaId: areaId || undefined, severity: severity || undefined, search, needsReview, assignedToMe };
  const columns = {
    reported: useBoardColumn("reported", filters),
    inProgress: useBoardColumn("inProgress", filters),
    resolved: useBoardColumn("resolved", filters),
  };
  const closed = useBoardColumn("closed", filters, showClosed);
  const { data: summary } = useDashboardSummary();
  const fieldRoles = useFieldRoles().data?.items ?? [];
  const teamName = (id: string | null) => pick(fieldRoles.find(item => item.id === id)?.name) || t("work.awaitingTeam");
  const areaName = (id: string | null) => pick(areas.find(item => item.id === id)?.name);

  const issuesOf = (query: (typeof columns)[Stage]) => query.data?.pages.flatMap(page => page.items) ?? [];
  const failed = stages.map(stage => columns[stage]).find(query => query.error && !query.data);
  const loading = stages.some(stage => columns[stage].isPending);

  const move = useMutation({
    mutationFn: ({ issue, to }: { issue: StaffIssue; to: Status }) =>
      unwrap(staffApi.POST("/v1/staff/issues/{issueId}/status", { params: { path: { issueId: issue.id } }, body: { to, version: issue.version } })),
    onSuccess: issue => onToast(t("toast.moved", { id: issue.refCode, status: t(`status.${issue.status}`) })),
    onError: error => onToast(errorText(error, t)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["staff"] }),
  });

  function request(issue: StaffIssue, to: Status) {
    if (to === issue.status) return;
    if (to === "resolved") { onSelect(issue.id); onToast(t("toast.needAfterPhoto")); return; }
    move.mutate({ issue, to });
  }

  function drop(event: React.DragEvent, stage: Stage) {
    event.preventDefault();
    const issue = dragged;
    setDragged(null);
    setOver(null);
    if (!issue || stageStatuses[stage].includes(issue.status)) return;
    const to = moves[issue.status]?.find(status => stageStatuses[stage].includes(status));
    if (to) request(issue, to);
    else onToast(t(stage === "resolved" ? "toast.startFirst" : "toast.cannotMove"));
  }

  const card = (issue: StaffIssue) => (
    <WorkCard key={issue.id} issue={issue} teamName={teamName(issue.fieldRoleId)} areaName={areaName(issue.areaId)} mode={mode} moves={moves[issue.status] ?? []}
      dragging={dragged?.id === issue.id} busy={move.isPending} onSelect={() => onSelect(issue.id)} onMove={status => request(issue, status)}
      onDragStart={event => { event.dataTransfer.setData("text/plain", issue.id); event.dataTransfer.effectAllowed = "move"; setDragged(issue); }}
      onDragEnd={() => { setDragged(null); setOver(null); }}/>
  );
  const row = (issue: StaffIssue) => (
    <button type="button" key={issue.id} onClick={() => onSelect(issue.id)}>
      <span><small dir="ltr">{issue.refCode}</small>{pick(issue.title)}</span>
      <StatusBadge status={issue.status}/>
    </button>
  );

  const metrics: Record<Stage, number> | undefined = summary && {
    reported: summary.byStatus.reported ?? 0,
    inProgress: (summary.byStatus.acknowledged ?? 0) + (summary.byStatus.in_progress ?? 0),
    resolved: summary.byStatus.resolved ?? 0,
  };
  const urgent = summary && (summary.openBySeverity.critical ?? 0) + (summary.openBySeverity.high ?? 0);
  const all = stages.flatMap(stage => issuesOf(columns[stage]));

  return (
    <section className="dashboard" aria-label={t("work.workspaceLabel", { role: t(`role.${role}`) })}>
      <header className="page-heading">
        <div>
          <span className="eyebrow">{cityName}</span>
          <h1>{t(`work.${mode}.title`)}</h1>
          <p>{t(`work.${mode}.text`)}</p>
        </div>
      </header>

      <div className="stats-grid">
        {stages.map(stage => (
          <article className="stat-card" key={stage}>
            <span className={`stat-icon ${stage === "reported" ? "slate" : stage === "inProgress" ? "amber" : "mint"}`}><Icon name={stage === "reported" ? "list" : stage === "inProgress" ? "clock" : "check"} size={21}/></span>
            <div><strong>{metrics ? formatNumber(metrics[stage]) : "—"}</strong><span>{t(`stage.${stage}`)}</span></div>
          </article>
        ))}
        <article className="stat-card">
          <span className="stat-icon red"><Icon name="alert" size={21}/></span>
          <div><strong>{urgent === undefined ? "—" : formatNumber(urgent)}</strong><span>{t("work.metrics.highPriority")}</span></div>
        </article>
      </div>

      <div className="filters">
        <label className="search-field"><Icon name="search" size={17}/><span className="sr-only">{t("work.find")}</span><input type="search" maxLength={100} value={text} onChange={event => setText(event.target.value)} placeholder={t("work.findPlaceholder")}/></label>
        <select aria-label={t("work.department")} value={fieldRoleId} onChange={event => setFieldRoleId(event.target.value)}>
          <option value="">{t("work.allDepartments")}</option>
          {fieldRoles.map(item => <option key={item.id} value={item.id}>{pick(item.name)}</option>)}
        </select>
        {areas.length > 0 && (
          <select aria-label={t("work.area")} value={areaId} onChange={event => setAreaId(event.target.value)}>
            <option value="">{t("work.allAreas")}</option>
            {areas.map(item => <option key={item.id} value={item.id}>{pick(item.name)}</option>)}
          </select>
        )}
        <select aria-label={t("work.priority")} value={severity} onChange={event => setSeverity(event.target.value as Severity | "")}>
          <option value="">{t("work.allPriorities")}</option>
          {severities.map(item => <option key={item} value={item}>{t(`severity.${item}`)}</option>)}
        </select>
        <label className="checkbox-row"><input type="checkbox" checked={needsReview} onChange={event => setNeedsReview(event.target.checked)}/>{t("work.onlyNeedsReview", { count: summary ? formatNumber(summary.needsReview) : "…" })}</label>
        {mode === "officer" && <label className="checkbox-row"><input type="checkbox" checked={assignedToMe} onChange={event => setAssignedToMe(event.target.checked)}/>{t("work.onlyMine")}</label>}
      </div>

      <div className="board-heading"><div><h2>{t(`work.${mode}.boardTitle`)}</h2><p>{t(`work.${mode}.boardText`)}</p></div></div>

      {failed || loading ? <QueryState isPending={loading} error={failed?.error} onRetry={() => stages.forEach(stage => void columns[stage].refetch())}/> : (
        <>
          {mode === "manager" && (
            <div className="kanban-board">
              {stages.map(stage => (
                <section key={stage} aria-label={t("work.columnLabel", { status: t(`stage.${stage}`) })} className={`kanban-column ${stageClass[stage]} ${over === stage ? "drop-active" : ""}`}
                  onDragOver={event => { if (dragged) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; setOver(stage); } }}
                  onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setOver(null); }}
                  onDrop={event => drop(event, stage)}>
                  <header><h3><i/>{t(`stage.${stage}`)}</h3><span className="count-badge">{formatNumber(issuesOf(columns[stage]).length)}{columns[stage].hasNextPage && "+"}</span></header>
                  <div className="kanban-cards">
                    {issuesOf(columns[stage]).map(card)}
                    {issuesOf(columns[stage]).length === 0 && <p className="board-empty pre-line">{t("work.emptyColumn", { status: t(`stage.${stage}`) })}</p>}
                    <LoadMore query={columns[stage]}/>
                  </div>
                </section>
              ))}
            </div>
          )}

          {mode === "officer" && (
            <div className="field-task-list">
              {stages.map(stage => (
                <section key={stage}>
                  <h3>{t(`stage.${stage}`)}<span>{formatNumber(issuesOf(columns[stage]).length)}{columns[stage].hasNextPage && "+"}</span></h3>
                  <div>{issuesOf(columns[stage]).map(card)}</div>
                  {issuesOf(columns[stage]).length === 0 && <p className="board-empty">{t("work.emptyJobs")}</p>}
                  <LoadMore query={columns[stage]}/>
                </section>
              ))}
            </div>
          )}

          {mode === "viewer" && (
            <>
              <div className="viewer-departments">
                {[...fieldRoles.map(item => item.id), null].filter(id => !fieldRoleId || id === fieldRoleId).map(id => {
                  const reports = all.filter(issue => issue.fieldRoleId === id);
                  return (
                    <section key={id ?? "none"}>
                      <h3>{teamName(id)}<span>{t("work.reportCount", { count: formatNumber(reports.length) })}</span></h3>
                      {reports.map(row)}
                      {reports.length === 0 && <p className="board-empty">{t("work.emptyMatching")}</p>}
                    </section>
                  );
                })}
              </div>
              {stages.map(stage => <LoadMore key={stage} query={columns[stage]}/>)}
            </>
          )}

          {summary && <BoardFigures summary={summary}/>}
          {summary && <RecentActivity items={summary.recentActivity} onSelect={onSelect}/>}

          <div className="viewer-departments closed-issues">
            <section>
              <h3>{t("work.closedTitle")}<button type="button" className="text-button" aria-expanded={showClosed} onClick={() => setShowClosed(!showClosed)}>{t(showClosed ? "work.closedHide" : "work.closedShow")}</button></h3>
              {showClosed && <QueryState isPending={closed.isPending} error={closed.error} onRetry={() => void closed.refetch()}/>}
              {showClosed && issuesOf(closed).map(row)}
              {showClosed && closed.data && issuesOf(closed).length === 0 && <p className="board-empty">{t("work.emptyMatching")}</p>}
              {showClosed && <LoadMore query={closed}/>}
            </section>
          </div>
        </>
      )}
    </section>
  );
}
