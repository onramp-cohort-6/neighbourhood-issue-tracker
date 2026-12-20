"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/icon";
import { Photo } from "@/components/ui/photo";
import { useT } from "@/i18n/provider";
import { municipalities, priorities, statuses, teams, type Issue, type Municipality, type Priority, type Status, type Team } from "@/lib/issues";
import { PhotoError, readPhoto } from "@/lib/photo";
import { MergeControls } from "./merge-controls";

type Props = {
  issue: Issue;
  issues: Issue[];
  canRoute: boolean;
  onUpdate: (issue: Issue) => void;
  onMerge: (targetId: string) => void;
};

/** Municipal review form: status, priority, team, rerouting, public note and after-photo. */
export function StaffReview({ issue, issues, canRoute, onUpdate, onMerge }: Props) {
  const t = useT();
  const [status, setStatus] = useState<Status>(issue.status);
  const [priority, setPriority] = useState<Priority>(issue.priority);
  const [team, setTeam] = useState<Team | "">(issue.team ?? "");
  const [city, setCity] = useState<Municipality>(issue.municipality);
  const [note, setNote] = useState("");
  const [afterPhoto, setAfterPhoto] = useState(issue.afterImage ?? "");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [uploading, setUploading] = useState(false);

  const duplicates = issues.filter(item => item.id !== issue.id && item.municipality === issue.municipality && item.category === issue.category && item.status !== "resolved");
  /** Wraps a setter so that any edit marks the form as unsaved again. */
  const edit = <T,>(setter: (value: T) => void) => (value: T) => { setter(value); setSaved(false); };

  async function choosePhoto(file?: File) {
    if (!file) return;
    setUploading(true);
    setError("");
    try { setAfterPhoto(await readPhoto(file)); setSaved(false); }
    catch (cause) { setError(t(`photo.error.${cause instanceof PhotoError ? cause.code : "read"}`)); }
    finally { setUploading(false); }
  }

  function save(event: React.FormEvent) {
    event.preventDefault();
    if (status === "resolved" && !afterPhoto && issue.status !== "resolved") { setError(t("review.errorAfterPhoto")); return; }
    const text = note.trim();
    onUpdate({
      ...issue, status, priority, municipality: city,
      team: team || undefined,
      afterImage: afterPhoto || undefined,
      updates: [...issue.updates, { at: new Date().toISOString(), message: text ? { kind: "note", text } : { kind: "reviewSaved", status, team: team || undefined, municipality: city } }],
    });
    setSaved(true);
    setNote("");
    setError("");
  }

  return (
    <section className="staff-controls">
      <h3><Icon name="building"/>{t("review.title")}</h3>
      <form className="form-stack" onSubmit={save}>
        <div className="form-row">
          <label>{t("review.status")}
            <select value={status} onChange={event => edit(setStatus)(event.target.value as Status)}>{statuses.map(item => <option key={item} value={item}>{t(`status.${item}`)}</option>)}</select>
          </label>
          <label>{t("review.priority")}
            <select value={priority} onChange={event => edit(setPriority)(event.target.value as Priority)}>{priorities.map(item => <option key={item} value={item}>{t(`priority.${item}`)}</option>)}</select>
          </label>
        </div>
        <label>{t("review.team")}
          <select value={team} onChange={event => edit(setTeam)(event.target.value as Team | "")}>
            <option value="">{t("team.unassigned")}</option>
            {teams.map(item => <option key={item} value={item}>{t(`team.${item}`)}</option>)}
          </select>
        </label>
        {canRoute && (
          <label>{t("review.route")}
            <select value={city} onChange={event => edit(setCity)(event.target.value as Municipality)}>{municipalities.map(item => <option key={item} value={item}>{t(`municipality.${item}`)}</option>)}</select>
          </label>
        )}
        <label>{t("review.note")}
          <textarea rows={2} value={note} onChange={event => edit(setNote)(event.target.value)} placeholder={t("review.notePlaceholder")} maxLength={1000}/>
        </label>
        {status === "resolved" && (
          <label>{t("review.afterPhoto")}
            <input type="file" accept="image/jpeg,image/png,image/webp" onChange={event => void choosePhoto(event.target.files?.[0])}/>
            {afterPhoto && <Photo className="after-preview" src={afterPhoto} alt={t("review.afterPreview")}/>}
          </label>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
        <button type="submit" disabled={uploading} className="button primary">{t(uploading ? "report.preparingPhoto" : saved ? "review.saved" : "review.save")}</button>
      </form>
      {duplicates.length > 0 && <MergeControls candidates={duplicates} onMerge={onMerge}/>}
    </section>
  );
}
