"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/icon";
import { PhotoPicker } from "@/components/ui/photo-picker";
import { useMunicipalities } from "@/hooks/use-municipalities";
import { usePhotos } from "@/hooks/use-photos";
import { useNearbyIssues } from "@/hooks/use-public-issues";
import { useFieldRoles, useIssueChange, useIssueTransfer, useMembers } from "@/hooks/use-staff-issues";
import { useI18n } from "@/i18n/provider";
import { asMultipart, staffApi } from "@/lib/api/client";
import { errorText, unwrap } from "@/lib/api/errors";
import type { Category, Severity, StaffIssueDetail, Status } from "@/lib/api/types";
import { categories, hazards, severities } from "@/lib/issues";
import { TextsForm, writtenTextsKey } from "./staff-texts";

type ActionProps = { issue: StaffIssueDetail; onDone: (message: string) => void };
type Props = { issue: StaffIssueDetail; manager: boolean; municipalityId: string; onClose: () => void; onToast: (message: string) => void };

const NOTE_LENGTH = 2000;
const isOpen = (status: Status) => status === "reported" || status === "acknowledged" || status === "in_progress";

/** The actions on an issue. Each one is its own call, because the API records who did what. */
export function StaffReview({ issue, manager, municipalityId, onClose, onToast }: Props) {
  const { t } = useI18n();
  const shared = { issue, onDone: onToast };
  const open = isOpen(issue.status);
  return (
    <section className="staff-controls">
      <h3><Icon name="building"/>{t("review.title")}</h3>
      <StatusActions {...shared}/>
      {issue.allowedTransitions.includes("resolved") && <ResolveForm {...shared}/>}
      {open && <ClassificationForm key={`c${issue.version}`} {...shared}/>}
      <TextsForm key={writtenTextsKey(issue)} {...shared}/>
      {open && manager && <AssignmentForm key={`a${issue.version}`} {...shared}/>}
      {manager && issue.allowedTransitions.includes("duplicate") && <MergeForm {...shared} municipalityId={municipalityId}/>}
      {open && manager && <TransferForm {...shared} municipalityId={municipalityId} onClose={onClose}/>}
    </section>
  );
}

function Failure({ error }: { error: unknown }) {
  const { t } = useI18n();
  return error ? <p className="form-error" role="alert">{errorText(error, t)}</p> : null;
}

/** Resolving needs photos and merging needs the other issue, so those two have their own forms. */
function StatusActions({ issue, onDone }: ActionProps) {
  const { t } = useI18n();
  const [note, setNote] = useState("");
  const change = useIssueChange(issue.id, (to: Status) => unwrap(staffApi.POST("/v1/staff/issues/{issueId}/status", {
    params: { path: { issueId: issue.id } }, body: { to, version: issue.version, note: note.trim() || undefined },
  })), () => { setNote(""); onDone(t("review.saved")); });
  const choices = issue.allowedTransitions.filter(status => status !== "resolved" && status !== "duplicate");
  if (choices.length === 0) return issue.allowedTransitions.length === 0 ? <p className="muted">{t("review.closed")}</p> : null;

  return (
    <div className="form-stack review-block">
      <label>{t("review.note")} <span className="optional">{t("common.optional")}</span>
        <textarea rows={2} value={note} maxLength={NOTE_LENGTH} onChange={event => setNote(event.target.value)} placeholder={t("review.notePlaceholder")}/>
      </label>
      <div className="inline-actions">
        {choices.map(to => (
          <button key={to} type="button" className={`button ${to === "rejected" || to === "cant_fix" ? "secondary" : "primary"}`} disabled={change.isPending} onClick={() => change.mutate(to)}>
            {t(to === "in_progress" && issue.status === "resolved" ? "review.reopen" : `review.move.${to as "acknowledged" | "in_progress" | "rejected" | "cant_fix"}`)}
          </button>
        ))}
      </div>
      <Failure error={change.error}/>
    </div>
  );
}

function ResolveForm({ issue, onDone }: ActionProps) {
  const { t } = useI18n();
  const picker = usePhotos();
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState("");
  const resolve = useIssueChange(issue.id, () => {
    const form = new FormData();
    form.append("note", note.trim());
    form.append("version", String(issue.version));
    picker.appendTo(form);
    return unwrap(staffApi.POST("/v1/staff/issues/{issueId}/resolve", { params: { path: { issueId: issue.id } }, ...asMultipart(form) }));
  }, () => onDone(t("review.resolved")));

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const missing = !note.trim() ? t("review.errorResolveNote") : picker.photos.length === 0 ? t("review.errorAfterPhoto") : "";
    setProblem(missing);
    if (!missing) resolve.mutate(undefined);
  }

  return (
    <form className="form-stack review-block" onSubmit={submit}>
      <h4>{t("review.resolveTitle")}</h4>
      <label>{t("review.resolveNote")}<textarea rows={2} aria-required value={note} maxLength={NOTE_LENGTH} onChange={event => { setNote(event.target.value); setProblem(""); }}/></label>
      <PhotoPicker picker={picker} label={t("review.afterPhoto")}/>
      {problem && <p className="form-error" role="alert">{problem}</p>}
      <Failure error={resolve.error}/>
      <button className="button primary" type="submit" disabled={resolve.isPending || picker.preparing}>{t("review.resolve")}</button>
    </form>
  );
}

function ClassificationForm({ issue, onDone }: ActionProps) {
  const { t } = useI18n();
  const [category, setCategory] = useState<Category>(issue.category);
  const [severity, setSeverity] = useState<Severity>(issue.severity);
  // The AI may name a danger twice: the boxes, and the comparison, go by the distinct ones.
  const stored = new Set<string>(issue.hazards);
  const [dangers, setDangers] = useState<string[]>([...stored]);
  const sameDangers = dangers.length === stored.size && dangers.every(item => stored.has(item));
  const save = useIssueChange(issue.id, () => unwrap(staffApi.PATCH("/v1/staff/issues/{issueId}/classification", {
    params: { path: { issueId: issue.id } },
    // The list of dangers replaces the one the AI gave, so it is only sent when someone changed it.
    body: { category, severity, ...(!sameDangers && { hazards: hazards.filter(item => dangers.includes(item)) }), version: issue.version },
  })), () => onDone(t("review.saved")));
  const unchanged = category === issue.category && severity === issue.severity && sameDangers;
  // Saving an unchanged one confirms what the AI chose, and shows a held-back issue to residents.
  const toConfirm = issue.needsReview || issue.heldBack;

  return (
    <form className="form-stack review-block" onSubmit={event => { event.preventDefault(); save.mutate(undefined); }}>
      <div className="form-row">
        <label>{t("table.category")}
          <select value={category} onChange={event => setCategory(event.target.value as Category)}>{categories.map(item => <option key={item} value={item}>{t(`category.${item}`)}</option>)}</select>
          {issue.residentCategory && <small className="field-hint">{t("review.residentCategory", { category: t(`category.${issue.residentCategory}`) })}</small>}
        </label>
        <label>{t("review.priority")}
          <select value={severity} onChange={event => setSeverity(event.target.value as Severity)}>{severities.map(item => <option key={item} value={item}>{t(`severity.${item}`)}</option>)}</select>
        </label>
      </div>
      <fieldset className="choice-grid">
        <legend>{t("review.hazards")}</legend>
        {hazards.map(item => (
          <label key={item} className="checkbox-row">
            <input type="checkbox" checked={dangers.includes(item)} onChange={event => setDangers(event.target.checked ? [...dangers, item] : dangers.filter(other => other !== item))}/>{t(`hazard.${item}`)}
          </label>
        ))}
      </fieldset>
      <small className="field-hint">{t("review.hazardsHint")}</small>
      <Failure error={save.error}/>
      <button className="button secondary" type="submit" disabled={save.isPending || (unchanged && !toConfirm)}>{t(unchanged && toConfirm ? "review.confirmClassification" : "review.saveClassification")}</button>
    </form>
  );
}

function AssignmentForm({ issue, onDone }: ActionProps) {
  const { t, pick } = useI18n();
  const fieldRoles = useFieldRoles().data?.items ?? [];
  const members = useMembers().data?.items ?? [];
  const [fieldRoleId, setFieldRoleId] = useState(issue.fieldRoleId ?? "");
  const [assigneeId, setAssigneeId] = useState(issue.assigneeId ?? "");
  const save = useIssueChange(issue.id, () => unwrap(staffApi.PATCH("/v1/staff/issues/{issueId}/assignment", {
    params: { path: { issueId: issue.id } }, body: { fieldRoleId: fieldRoleId || null, assigneeId: assigneeId || null, version: issue.version },
  })), () => onDone(t("review.saved")));
  const officers = members.filter(member => member.active && member.role === "field_officer" && (!fieldRoleId || member.fieldRoleId === fieldRoleId));

  return (
    <form className="form-stack review-block" onSubmit={event => { event.preventDefault(); save.mutate(undefined); }}>
      <div className="form-row">
        <label>{t("review.team")}
          <select value={fieldRoleId} onChange={event => { setFieldRoleId(event.target.value); setAssigneeId(""); }}>
            <option value="">{t("review.unassigned")}</option>
            {fieldRoles.filter(item => item.active || item.id === issue.fieldRoleId).map(item => <option key={item.id} value={item.id}>{pick(item.name)}</option>)}
          </select>
        </label>
        <label>{t("review.assignee")}
          <select value={assigneeId} onChange={event => setAssigneeId(event.target.value)}>
            <option value="">{t("review.anyone")}</option>
            {officers.map(member => <option key={member.id} value={member.id}>{member.displayName}</option>)}
          </select>
        </label>
      </div>
      <Failure error={save.error}/>
      <button className="button secondary" type="submit" disabled={save.isPending || (fieldRoleId === (issue.fieldRoleId ?? "") && assigneeId === (issue.assigneeId ?? ""))}>{t("review.saveAssignment")}</button>
    </form>
  );
}

function MergeForm({ issue, municipalityId, onDone }: ActionProps & { municipalityId: string }) {
  const { t, pick } = useI18n();
  const [target, setTarget] = useState(issue.possibleDuplicateOf ?? "");
  const [confirmed, setConfirmed] = useState(false);
  const nearby = useNearbyIssues(issue.location);
  const candidates = nearby.data?.items.filter(item => item.id !== issue.id && item.municipalityId === municipalityId) ?? [];
  const merge = useIssueChange(issue.id, () => unwrap(staffApi.POST("/v1/staff/issues/{issueId}/merge", {
    params: { path: { issueId: issue.id } }, body: { intoIssueId: target, version: issue.version },
  })), () => onDone(t("toast.merged")));
  const chosen = candidates.some(item => item.id === target) ? target : "";
  if (candidates.length === 0) return null;

  return (
    <div className="merge-controls">
      <h3>{t("merge.title")}</h3>
      <p className="small muted">{t("merge.text")}</p>
      <label>{t("merge.keep")}
        <select value={chosen} onChange={event => { setTarget(event.target.value); setConfirmed(false); }}>
          <option value="">{t("merge.select")}</option>
          {candidates.map(item => <option key={item.id} value={item.id}>{item.refCode} · {pick(item.title)}{item.id === issue.possibleDuplicateOf && ` (${t("merge.suggested")})`}</option>)}
        </select>
      </label>
      <label className="checkbox-row"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)}/>{t("merge.confirm")}</label>
      <Failure error={merge.error}/>
      <button type="button" className="button secondary" disabled={!chosen || !confirmed || merge.isPending} onClick={() => merge.mutate(undefined)}>{t("merge.action")}</button>
    </div>
  );
}

function TransferForm({ issue, municipalityId, onDone, onClose }: ActionProps & { municipalityId: string; onClose: () => void }) {
  const { t, pick } = useI18n();
  const { items } = useMunicipalities();
  const [target, setTarget] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const transfer = useIssueTransfer(issue.id, issue.version, () => { onDone(t("transfer.done", { id: issue.refCode })); onClose(); });
  const others = items.filter(item => item.id !== municipalityId);
  if (others.length === 0) return null;

  return (
    <div className="merge-controls">
      <h3>{t("transfer.title")}</h3>
      <p className="small muted">{t("transfer.text")}</p>
      <label>{t("transfer.to")}
        <select value={target} onChange={event => { setTarget(event.target.value); setConfirmed(false); }}>
          <option value="">{t("transfer.select")}</option>
          {others.map(item => <option key={item.id} value={item.id}>{pick(item.name)}</option>)}
        </select>
      </label>
      <label className="checkbox-row"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)}/>{t("transfer.confirm")}</label>
      <Failure error={transfer.error}/>
      <button type="button" className="button secondary" disabled={!target || !confirmed || transfer.isPending} onClick={() => transfer.mutate({ toMunicipalityId: target })}>{t("transfer.action")}</button>
    </div>
  );
}
