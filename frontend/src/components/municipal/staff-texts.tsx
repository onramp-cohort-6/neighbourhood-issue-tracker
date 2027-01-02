"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Failure } from "@/components/staff/failure";
import { useIssueChange } from "@/hooks/use-staff-issues";
import { directions, locales, type Locale } from "@/i18n/config";
import { useI18n } from "@/i18n/provider";
import { staffApi } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { LocalizedText, StaffIssueDetail } from "@/lib/api/types";

type Props = { issue: StaffIssueDetail; onDone: (message: string) => void };
type Typed = Partial<Record<Locale, string>>;

/** What the API takes for one language of a title or of a description. */
const TEXT_LENGTH = 2000;
/**
 * The worker translates the AI's languages again from the new text, which also raises the issue's version.
 * The issue is read again a few times: most translations are back for the first, the later ones catch a slow
 * model or a retry. Should all of them miss, the next action is refused as out of date and reads the issue itself.
 */
const RETRANSLATED_AFTER_MS = [5000, 15000, 30000, 60000];

/**
 * Changes when a text a person wrote changes: after a save here, or a colleague's correction. The form starts
 * again then, so nobody saves over a text they never saw. The AI's translations coming back do not change it,
 * so what someone goes on to type in another language is kept.
 */
export function writtenTextsKey(issue: StaffIssueDetail) {
  const written = (field: "title" | "description") => Object.entries(issue[field] ?? {}).filter(([language]) => !issue.machineTranslated[field].includes(language));
  return `${issue.id}:${JSON.stringify([written("title"), written("description")])}`;
}

/** Only the languages whose text was really rewritten. A language cannot be emptied, so an empty field is left out. */
function rewritten(typed: Typed, saved: LocalizedText | null): LocalizedText | undefined {
  const changed = locales.flatMap(language => {
    const text = typed[language]?.trim();
    return text && text !== (saved?.[language] ?? "") ? [[language, text] as const] : [];
  });
  return changed.length > 0 ? Object.fromEntries(changed) : undefined;
}

/** For staff: put right a title the AI got wrong, or a translation that reads badly, one language at a time. */
export function TextsForm({ issue, onDone }: Props) {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const [language, setLanguage] = useState<Locale>(locale);
  const [title, setTitle] = useState<Typed>({});
  const [description, setDescription] = useState<Typed>({});
  const newTitle = rewritten(title, issue.title);
  const newDescription = rewritten(description, issue.description);

  const save = useIssueChange(issue.id, () => unwrap(staffApi.PATCH("/v1/staff/issues/{issueId}/texts", {
    params: { path: { issueId: issue.id } },
    body: { ...(newTitle && { title: newTitle }), ...(newDescription && { description: newDescription }), version: issue.version },
  })), () => {
    onDone(t("review.textsSaved"));
    for (const delay of RETRANSLATED_AFTER_MS) window.setTimeout(() => void queryClient.invalidateQueries({ queryKey: ["staff", "issue", issue.id] }), delay);
  });

  // Nothing can be typed while a save is on its way: it would not be part of that save, and the form starts again after it.
  const shared = { dir: directions[language], lang: language, disabled: save.isPending } as const;
  const note = (field: "title" | "description") => {
    const saved = field === "title" ? issue.title : issue.description;
    if (!saved?.[language]) return <small className="field-hint">{t("review.noText")}</small>;
    return issue.machineTranslated[field].includes(language) ? <small className="field-hint">{t("review.aiWritten")}</small> : null;
  };

  return (
    <details className="review-block text-editor">
      <summary>{t("review.textsTitle")}</summary>
      <form className="form-stack" onSubmit={event => { event.preventDefault(); save.mutate(undefined); }}>
        <p className="muted small">{t("review.textsHint")}</p>
        <label>{t("common.language")}
          <select value={language} disabled={save.isPending} onChange={event => setLanguage(event.target.value as Locale)}>
            {locales.map(item => <option key={item} value={item}>{t(`language.${item}`)}</option>)}
          </select>
        </label>
        <label>{t("review.textTitle")}
          <input {...shared} maxLength={TEXT_LENGTH} value={title[language] ?? issue.title[language] ?? ""} onChange={event => setTitle({ ...title, [language]: event.target.value })}/>
          {note("title")}
        </label>
        <label>{t("review.textDescription")}
          <textarea rows={3} {...shared} maxLength={TEXT_LENGTH} value={description[language] ?? issue.description?.[language] ?? ""} onChange={event => setDescription({ ...description, [language]: event.target.value })}/>
          {note("description")}
        </label>
        <Failure error={save.error}/>
        <button className="button secondary" type="submit" disabled={save.isPending || (!newTitle && !newDescription)}>{t("review.saveTexts")}</button>
      </form>
    </details>
  );
}
