"use client";

import { useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { useFieldRoleSave } from "@/hooks/use-staff-admin";
import { useI18n } from "@/i18n/provider";
import type { Category, FieldRole } from "@/lib/api/types";
import { categories } from "@/lib/issues";
import { Failure } from "./failure";
import { emptied, hasText, LocalizedFields, namesOf, rewritten, toLocalized } from "./localized-fields";

type Props = { team?: FieldRole; onClose: () => void; onToast: (message: string) => void };

/** Creates a team, or changes one. New reports of a team's categories go to it. */
export function TeamDialog({ team, onClose, onToast }: Props) {
  const { t } = useI18n();
  const save = useFieldRoleSave();
  const [name, setName] = useState(namesOf(team?.name));
  const [description, setDescription] = useState(namesOf(team?.description));
  const [chosen, setChosen] = useState<Category[]>(team?.categories ?? []);
  const [active, setActive] = useState(team?.active ?? true);
  const [problem, setProblem] = useState("");

  function submit(event: React.FormEvent) {
    event.preventDefault();
    // The API keeps a language it is not sent, so emptying one would change nothing and still say saved.
    const cleared = [...new Set([...emptied(name, team?.name), ...emptied(description, team?.description)])];
    const wrong = !hasText(name) || !hasText(description) ? t("team.incomplete")
      : cleared.length > 0 ? t("team.cannotEmpty", { languages: cleared.map(language => t(`language.${language}`)).join(", ") }) : "";
    setProblem(wrong);
    if (wrong) return;
    // Of an existing team only what was rewritten is sent: the translations the API made stay its own, and follow the text.
    const texts = team ? { name: rewritten(name, team.name), description: rewritten(description, team.description) } : { name: toLocalized(name), description: toLocalized(description) };
    save.mutate(
      { fieldRoleId: team?.id, ...texts, categories: chosen, ...(team && { active }) },
      { onSuccess: () => { onToast(t("team.saved")); onClose(); } },
    );
  }

  return (
    <Dialog title={t(team ? "team.editTeam" : "team.addTeam")} onClose={onClose}>
      <div className="dialog-body">
        <form className="form-stack" onSubmit={submit}>
          <LocalizedFields label={t("team.teamName")} value={name} onChange={setName} maxLength={120}/>
          <LocalizedFields label={t("team.teamDescription")} value={description} onChange={setDescription} maxLength={500} multiline/>
          <p className="muted small">{t("team.descriptionHelp")}</p>
          <fieldset className="choice-grid">
            <legend>{t("team.categories")}</legend>
            {categories.map(category => (
              <label key={category} className="checkbox-row">
                <input type="checkbox" checked={chosen.includes(category)}
                  onChange={event => setChosen(event.target.checked ? [...chosen, category] : chosen.filter(item => item !== category))}/>
                <span>{t(`category.${category}`)}</span>
              </label>
            ))}
          </fieldset>
          {team && <label className="checkbox-row"><input type="checkbox" checked={active} onChange={event => setActive(event.target.checked)}/><span>{t("team.teamActiveHelp")}</span></label>}
          {problem && <p className="form-error" role="alert">{problem}</p>}
          <Failure error={save.error}/>
          <button className="button primary" type="submit" disabled={save.isPending}>{t("common.save")}</button>
        </form>
      </div>
    </Dialog>
  );
}
