"use client";

import { useState } from "react";
import { AreasMap } from "@/components/map/areas-map";
import { BoundaryEditor } from "@/components/map/boundary-editor";
import { Dialog } from "@/components/ui/dialog";
import { QueryState } from "@/components/ui/query-state";
import { useAreaActions, useAreas } from "@/hooks/use-areas";
import { useIssueList } from "@/hooks/use-public-issues";
import { useI18n } from "@/i18n/provider";
import type { Area, Boundary } from "@/lib/api/types";
import { toLatLngs } from "@/lib/boundary";
import { isInLebanon, type LatLng } from "@/lib/geo";
import { Failure } from "./failure";
import { emptied, hasText, LocalizedFields, namesOf, toLocalized } from "./localized-fields";

const NAME_LENGTH = 120;

type Props = { cityName: string; municipalityId: string; onToast: (message: string) => void };

/** For managers: the neighbourhoods, markets and streets the municipality is talked about in. */
export function AreasPage({ cityName, municipalityId, onToast }: Props) {
  const { t, pick } = useI18n();
  const areas = useAreas();
  const [open, setOpen] = useState<Area | "new" | null>(null);
  const items = areas.data?.items ?? [];
  // Before the first area is drawn, the municipality's issues say where on the map it is.
  const issues = useIssueList({ municipalityId, limit: 50 }).data?.pages[0].items ?? [];
  const fitTo = issues.map(issue => issue.location).filter(isInLebanon);

  return (
    <section className="operations">
      <header className="operations-heading">
        <div><span className="eyebrow">{t("areas.eyebrow", { city: cityName })}</span><h1>{t("areas.title")}</h1><p>{t("areas.text")}</p></div>
        <button className="button primary" onClick={() => setOpen("new")}>{t("areas.add")}</button>
      </header>
      <QueryState isPending={areas.isPending} error={areas.error} onRetry={() => void areas.refetch()}/>
      {areas.data && items.length === 0 && <p className="panel empty-note">{t("areas.empty")}</p>}
      {items.length > 0 && (
        <div className="areas-layout">
          <div className="panel"><AreasMap areas={items} onSelect={setOpen}/></div>
          <ul className="panel areas-list">
            {items.map(area => <li key={area.id}><span>{pick(area.name)}</span><button className="text-button" aria-label={`${t("common.edit")}: ${pick(area.name)}`} onClick={() => setOpen(area)}>{t("common.edit")}</button></li>)}
          </ul>
        </div>
      )}
      {open && <AreaDialog key={open === "new" ? "new" : open.id} area={open === "new" ? undefined : open} areas={items} fitTo={fitTo} onClose={() => setOpen(null)} onToast={onToast}/>}
    </section>
  );
}

type DialogProps = { area?: Area; areas: Area[]; fitTo: LatLng[]; onClose: () => void; onToast: (message: string) => void };

function AreaDialog({ area, areas, fitTo, onClose, onToast }: DialogProps) {
  const { t } = useI18n();
  const { save, remove } = useAreaActions();
  const [name, setName] = useState(namesOf(area?.name));
  const [boundary, setBoundary] = useState<Boundary>();
  /** A new outline was begun and is not valid yet. Saving would keep the old one and still say saved. */
  const [unfinished, setUnfinished] = useState(false);
  const [problem, setProblem] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const backdrop = areas.map(item => toLatLngs(item.boundary));
  // The map opens on the area being changed; for a new one, on where the issues are.
  const focus = area ? toLatLngs(area.boundary).flatMap(polygon => polygon.flat()).map(([lat, lng]) => ({ lat, lng })) : fitTo;
  // One action at a time: a save that ends after a removal would close the dialog saying "saved".
  const busy = save.isPending || remove.isPending;

  function submit(event: React.FormEvent) {
    event.preventDefault();
    // The API keeps a language it is not sent, so emptying one would change nothing and still say saved.
    const cleared = emptied(name, area?.name);
    const missing = !hasText(name) ? t("team.incomplete")
      : cleared.length > 0 ? t("team.cannotEmpty", { languages: cleared.map(language => t(`language.${language}`)).join(", ") })
      : !area && !boundary ? t("areas.needsOutline") : unfinished ? t("areas.outlineUnfinished") : "";
    setProblem(missing);
    if (missing) return;
    save.mutate({ areaId: area?.id, name: toLocalized(name), ...(boundary && { boundary }) }, { onSuccess: () => { onToast(t("areas.saved")); onClose(); } });
  }

  return (
    <Dialog title={t(area ? "areas.edit" : "areas.add")} onClose={onClose} wide>
      <div className="dialog-body">
        <form className="form-stack review-block" onSubmit={submit}>
          <LocalizedFields label={t("areas.name")} value={name} onChange={setName} maxLength={NAME_LENGTH}/>
          <div>
            <strong>{t("areas.outline")}</strong>
            <p className="muted small">{t(area ? "areas.outlineReplace" : "areas.outlineDraw")}</p>
            <BoundaryEditor onChange={(outline, started) => { setBoundary(outline); setUnfinished(Boolean(started) && !outline); setProblem(""); }} backdrop={backdrop} fitTo={focus}/>
          </div>
          {problem && <p className="form-error" role="alert">{problem}</p>}
          <Failure error={save.error}/>
          <button className="button primary" type="submit" disabled={busy}>{t("common.save")}</button>
        </form>
        {area && (
          <div className="form-stack">
            <label className="checkbox-row"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)}/>{t("areas.removeConfirm")}</label>
            <Failure error={remove.error}/>
            <button type="button" className="button secondary" disabled={!confirmed || busy}
              onClick={() => remove.mutate(area.id, { onSuccess: () => { onToast(t("areas.removed")); onClose(); } })}>{t("areas.remove")}</button>
          </div>
        )}
      </div>
    </Dialog>
  );
}
