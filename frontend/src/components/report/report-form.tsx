"use client";

import { useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { useT } from "@/i18n/provider";
import { categories, type Issue, type Municipality } from "@/lib/issues";
import { PhotoError, readPhoto } from "@/lib/photo";
import { DetailsStep, type ReportDetails } from "./details-step";
import { LocationStep } from "./location-step";
import { PhotoStep } from "./photo-step";
import { ReviewStep } from "./review-step";

type Props = {
  municipality: Municipality;
  issues: Issue[];
  onClose: () => void;
  onSubmit: (issue: Issue) => void;
  onSupport: (id: string) => void;
};

const stepKeys = ["details", "location", "photo", "review"] as const;
type StepKey = (typeof stepKeys)[number];

export function ReportForm({ municipality, issues, onClose, onSubmit, onSupport }: Props) {
  const t = useT();
  const [step, setStep] = useState<StepKey>("details");
  const [photo, setPhoto] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [details, setDetails] = useState<ReportDetails>({ title: "", description: "", category: categories[0], city: municipality, location: "" });
  const [duplicateChecked, setDuplicateChecked] = useState(false);

  const index = stepKeys.indexOf(step);
  const similar = issues.filter(issue => issue.municipality === details.city && issue.category === details.category && issue.status !== "resolved").slice(0, 2);

  function goTo(next: StepKey) { setError(""); setStep(next); }
  const next = () => goTo(stepKeys[index + 1]);

  async function upload(file?: File) {
    if (!file) return;
    setError("");
    setBusy(true);
    try { setPhoto(await readPhoto(file)); }
    catch (cause) { setError(t(`photo.error.${cause instanceof PhotoError ? cause.code : "read"}`)); }
    finally { setBusy(false); }
  }

  function changeDetails(updated: ReportDetails) {
    // A different category or municipality means a different set of similar reports.
    if (updated.category !== details.category || updated.city !== details.city) setDuplicateChecked(false);
    setError("");
    setDetails(updated);
  }

  function submit() {
    const now = new Date();
    onSubmit({
      id: `BL-${now.getTime().toString().slice(-7)}`,
      title: details.title.trim(),
      description: details.description.trim(),
      location: details.location.trim(),
      category: details.category,
      municipality: details.city,
      status: "reported", priority: "medium", votes: 1, date: now.toISOString(),
      position: details.pin && { lat: details.pin.lat, lng: details.pin.lng },
      image: photo || undefined, mine: true,
      updates: [{ at: now.toISOString(), message: { kind: "savedInBrowser" } }],
    });
  }

  const footerAction = {
    details: <button className="button primary" form="step-form" type="submit">{t("common.continue")}</button>,
    location: <button className="button primary" form="step-form" type="submit">{t("common.continue")}</button>,
    photo: <button className="button primary" disabled={busy} onClick={next}>{t(busy ? "report.preparingPhoto" : photo ? "report.reviewReport" : "report.photo.continueWithout")}</button>,
    review: <button className="button primary" disabled={similar.length > 0 && !duplicateChecked} onClick={submit}>{t("report.submit")}</button>,
  }[step];

  return (
    <Dialog title={t("report.title")} onClose={onClose} wide>
      <div className="report-steps">
        {stepKeys.map((key, position) => (
          <div key={key} className={index >= position ? "active" : ""}>
            <span>{index > position ? <Icon name="check" size={14}/> : position + 1}</span>{t(`report.steps.${key}`)}
          </div>
        ))}
      </div>
      <div className="dialog-body">
        {step === "details" && <DetailsStep details={details} onChange={changeDetails} onSubmit={() => (details.title.trim() ? next() : setError(t("report.errorTitle")))}/>}
        {step === "location" && <LocationStep details={details} onChange={changeDetails} onSubmit={() => (!details.location.trim() ? setError(t("report.errorLocation")) : details.pin?.unconfirmed ? setError(t("report.errorConfirmPin")) : next())}/>}
        {step === "photo" && <PhotoStep photo={photo} onUpload={file => void upload(file)} onRemove={() => setPhoto("")}/>}
        {step === "review" && <ReviewStep photo={photo} details={details} similar={similar} duplicateChecked={duplicateChecked} onDuplicateChecked={setDuplicateChecked} onSupport={onSupport}/>}
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
      <div className="dialog-footer">
        <button className="button secondary" onClick={() => (index > 0 ? goTo(stepKeys[index - 1]) : onClose())}>{t(index > 0 ? "common.back" : "common.cancel")}</button>
        <span className="muted small">{t("report.anonymous")}</span>
        {footerAction}
      </div>
    </Dialog>
  );
}
