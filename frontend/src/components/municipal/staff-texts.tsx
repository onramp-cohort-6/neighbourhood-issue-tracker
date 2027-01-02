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

const TITLE_LENGTH = 200;
const DESCRIPTION_LENGTH = 2000;
/**
 * The worker translates the AI's languages again from the new text, which also raises the issue's version.
 * The issue is read again twice: most translations are back for the first, and the second catches a slow one.
 */
const RETRANSLATED_AFTER_MS = [5000, 15000];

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
    // What was typed is saved now. The form stays as it is, so a language someone goes on to write is not lost when the translations arrive.
    setTitle({});
    setDescription({});
    for (const delay of RETRANSLATED_AFTER_MS) window.setTimeout(() => void queryClient.invalidateQueries({ queryKey: ["staff", "issue", issue.id] }), delay);
  });

  const shared = { dir: directions[language], lang: language } as const;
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
          <select value={language} onChange={event => setLanguage(event.target.value as Locale)}>
            {locales.map(item => <option key={item} value={item}>{t(`language.${item}`)}</option>)}
          </select>
        </label>
        <label>{t("review.textTitle")}
          <input {...shared} maxLength={TITLE_LENGTH} value={title[language] ?? issue.title[language] ?? ""} onChange={event => setTitle({ ...title, [language]: event.target.value })}/>
          {note("title")}
        </label>
        <label>{t("review.textDescription")}
          <textarea rows={3} {...shared} maxLength={DESCRIPTION_LENGTH} value={description[language] ?? issue.description?.[language] ?? ""} onChange={event => setDescription({ ...description, [language]: event.target.value })}/>
          {note("description")}
        </label>
        <Failure error={save.error}/>
        <button className="button secondary" type="submit" disabled={save.isPending || (!newTitle && !newDescription)}>{t("review.saveTexts")}</button>
      </form>
    </details>
  );
}
