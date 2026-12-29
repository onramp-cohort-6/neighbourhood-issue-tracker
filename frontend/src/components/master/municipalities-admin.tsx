"use client";

import { useState } from "react";
import { BoundaryEditor } from "@/components/map/boundary-editor";
import { Failure } from "@/components/staff/failure";
import { hasText, LocalizedFields, namesOf, toLocalized } from "@/components/staff/localized-fields";
import { Dialog } from "@/components/ui/dialog";
import { QueryState } from "@/components/ui/query-state";
import { SetupLinkNotice } from "@/components/ui/setup-link";
import { useAdminMunicipalities, useMunicipalityActions } from "@/hooks/use-staff-admin";
import { useI18n } from "@/i18n/provider";
import type { AdminMunicipality, Boundary, SetupLink } from "@/lib/api/types";

const statuses = ["onboarding", "active", "suspended"] as const;

/** For the platform administrator: add a municipality, draw its area, open or pause it, name its manager. */
export function MunicipalitiesAdmin({ onToast }: { onToast: (message: string) => void }) {
  const { t, pick, formatNumber, formatDate } = useI18n();
  const list = useAdminMunicipalities();
  const [open, setOpen] = useState<AdminMunicipality | "new" | null>(null);

  return (
    <section className="operations master-dashboard">
      <header className="operations-heading">
        <div><span className="eyebrow">{t("master.eyebrow")}</span><h1>{t("municipalities.title")}</h1><p>{t("municipalities.text")}</p></div>
        <button className="button primary" onClick={() => setOpen("new")}>{t("municipalities.add")}</button>
      </header>
      <QueryState isPending={list.isPending} error={list.error} onRetry={() => void list.refetch()}/>
      {list.data && (
        <div className="panel table-scroll admin-table">
          <table>
            <thead><tr><th>{t("table.municipality")}</th><th>{t("team.state")}</th><th>{t("municipalities.boundary")}</th><th>{t("municipalities.staff")}</th><th>{t("municipalities.since")}</th><th/></tr></thead>
            <tbody>
              {list.data.items.map(item => (
                <tr key={item.id}>
                  <th scope="row"><span className="table-text"><span>{pick(item.name)}</span><small dir="ltr">{item.slug}</small></span></th>
                  <td><span className={`state-pill ${item.status === "active" ? "on" : "off"}`}>{t(`municipalities.status.${item.status}`)}</span></td>
                  <td>{item.hasBoundary ? t("municipalities.boundarySet") : <span className="form-error">{t("municipalities.boundaryMissing")}</span>}</td>
                  <td>{formatNumber(item.staffCount)}</td>
                  <td>{formatDate(item.createdAt)}</td>
                  <td><button className="text-button" onClick={() => setOpen(item)}>{t("common.edit")}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && <MunicipalityDialog municipality={open === "new" ? undefined : open} onClose={() => setOpen(null)} onToast={onToast}/>}
    </section>
  );
}

type DialogProps = { municipality?: AdminMunicipality; onClose: () => void; onToast: (message: string) => void };

function MunicipalityDialog({ municipality, onClose, onToast }: DialogProps) {
  const { t } = useI18n();
  const { save } = useMunicipalityActions();
  const [name, setName] = useState(namesOf(municipality?.name));
  const [slug, setSlug] = useState("");
  const [status, setStatus] = useState(municipality?.status ?? "onboarding");
  const [boundary, setBoundary] = useState<Boundary>();
  const [incomplete, setIncomplete] = useState(false);
  // Residents are only sent to a municipality that is active and has an area.
  const cannotOpen = status === "active" && !boundary && !municipality?.hasBoundary;

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setIncomplete(!hasText(name));
    if (!hasText(name) || cannotOpen) return;
    save.mutate(
      { municipalityId: municipality?.id, name: toLocalized(name), ...(boundary && { boundary }), ...(municipality ? { status } : { slug: slug.trim() }) },
      { onSuccess: () => { onToast(t("municipalities.saved")); onClose(); } },
    );
  }

  return (
    <Dialog title={municipality ? t("municipalities.edit") : t("municipalities.add")} onClose={onClose} wide>
      <div className="dialog-body">
        <form className="form-stack review-block" onSubmit={submit}>
          <LocalizedFields label={t("municipalities.name")} value={name} onChange={setName} maxLength={120}/>
          {!municipality && (
            <label>{t("municipalities.slug")}
              <input required dir="ltr" pattern="[a-z0-9]+(-[a-z0-9]+)*" minLength={2} maxLength={40} value={slug} onChange={event => setSlug(event.target.value.toLowerCase())}/>
              <small className="muted">{t("municipalities.slugHelp")}</small>
            </label>
          )}
          {municipality && (
            <label>{t("team.state")}
              <select value={status} onChange={event => setStatus(event.target.value as typeof status)}>
                {statuses.map(item => <option key={item} value={item}>{t(`municipalities.status.${item}`)}</option>)}
              </select>
              <small className="muted">{t(`municipalities.statusHelp.${status}`)}</small>
            </label>
          )}
          <div>
            <strong>{t("municipalities.boundary")}</strong>
            <p className="muted small">{t(municipality?.hasBoundary ? "municipalities.boundaryReplace" : "municipalities.boundaryDraw")}</p>
            <BoundaryEditor onChange={setBoundary}/>
          </div>
          {incomplete && <p className="form-error" role="alert">{t("team.incomplete")}</p>}
          {cannotOpen && <p className="form-error" role="alert">{t("municipalities.needsBoundary")}</p>}
          <Failure error={save.error}/>
          <button className="button primary" type="submit" disabled={save.isPending}>{t("common.save")}</button>
        </form>
        {municipality && <ManagerForm municipalityId={municipality.id}/>}
      </div>
    </Dialog>
  );
}

function ManagerForm({ municipalityId }: { municipalityId: string }) {
  const { t } = useI18n();
  const { addManager } = useMunicipalityActions();
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [link, setLink] = useState<SetupLink>();

  function submit(event: React.FormEvent) {
    event.preventDefault();
    addManager.mutate({ municipalityId, displayName: displayName.trim(), email: email.trim() }, { onSuccess: result => { setLink(result.setupLink); setDisplayName(""); setEmail(""); } });
  }

  return (
    <form className="form-stack" onSubmit={submit}>
      <h4>{t("municipalities.managerTitle")}</h4>
      <p className="muted small">{t("municipalities.managerText")}</p>
      <label>{t("team.name")}<input required maxLength={120} value={displayName} onChange={event => setDisplayName(event.target.value)}/></label>
      <label>{t("login.email")}<input type="email" dir="ltr" required maxLength={254} value={email} onChange={event => setEmail(event.target.value)}/></label>
      <Failure error={addManager.error}/>
      {link && <SetupLinkNotice link={link}/>}
      <button className="button secondary" type="submit" disabled={addManager.isPending}>{t("municipalities.addManager")}</button>
    </form>
  );
}
