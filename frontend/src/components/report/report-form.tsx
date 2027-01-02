"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Pin } from "@/components/map/location-picker";
import { Dialog } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { PhotoPicker } from "@/components/ui/photo-picker";
import { useNearbyIssues } from "@/hooks/use-public-issues";
import { useDebounced } from "@/hooks/use-debounced";
import { usePhotos } from "@/hooks/use-photos";
import { useI18n } from "@/i18n/provider";
import { asMultipart, publicApi } from "@/lib/api/client";
import { withDevice } from "@/lib/api/device";
import { errorText, unwrap } from "@/lib/api/errors";
import type { Category } from "@/lib/api/types";
import type { LatLng } from "@/lib/geo";
import { LocationStep } from "./location-step";
import { ReviewStep } from "./review-step";

type Props = {
  /** Where the map opens before there is a pin. */
  center?: LatLng;
  onClose: () => void;
  onSent: (refCode: string) => void;
  onSupport: (issueId: string) => void;
};

// The photo comes first: the category and the title are read from it.
const stepKeys = ["details", "location", "confirm"] as const;
type StepKey = (typeof stepKeys)[number];
const MIN_GUESS_LENGTH = 12;

export function ReportForm({ center, onClose, onSent, onSupport }: Props) {
  const { t, tr, pick, locale, formatDateTime } = useI18n();
  const queryClient = useQueryClient();
  const picker = usePhotos();
  const [step, setStep] = useState<StepKey>("details");
  const [pin, setPin] = useState<Pin>();
  const [description, setDescription] = useState("");
  const [followEmail, setFollowEmail] = useState("");
  const [duplicateChecked, setDuplicateChecked] = useState(false);
  /** What the resident picked. Undefined until they touch the list, which until then shows what was offered. */
  const [picked, setPicked] = useState<Category | "">();
  /** The guess as it stood when the last step opened. A guess that comes in later must not change what the resident is looking at. */
  const [offered, setOffered] = useState<Category | "">("");
  const [problem, setProblem] = useState("");

  const confirmed = pin && !pin.unconfirmed ? { lat: pin.lat, lng: pin.lng } : undefined;
  const area = useQuery({
    queryKey: ["geo", confirmed],
    queryFn: () => unwrap(publicApi.GET("/v1/geo/resolve", { params: { query: confirmed! } })),
    enabled: confirmed !== undefined,
  });
  const nearby = useNearbyIssues(confirmed);
  const similar = nearby.data?.items.slice(0, 3) ?? [];
  const quota = useQuery({
    queryKey: ["report-quota"],
    queryFn: () => withDevice(header => unwrap(publicApi.GET("/v1/devices/me/report-quota", { params: { header } }))),
    staleTime: 0,
  });
  const limitReached = quota.data?.remaining === 0;
  // A guess from the words, shown while typing. The photo still decides.
  const typed = useDebounced(description.trim(), 600);
  const suggest = (place?: LatLng) => withDevice(header => unwrap(publicApi.POST("/v1/reports/category-suggestion", { params: { header }, body: { description: typed, locale, ...place } })));
  const guess = useQuery({
    queryKey: ["category-suggestion", typed, locale],
    queryFn: () => suggest(),
    enabled: typed.length >= MIN_GUESS_LENGTH,
    staleTime: Infinity,
    retry: false,
  });
  const guessed = typed.length >= MIN_GUESS_LENGTH && guess.data?.category && guess.data.confidence >= 0.5 ? guess.data.category : null;
  const category = picked ?? offered;
  // Asked again on the last step, with the place: that answer names the team. The category stays the first guess,
  // so it neither changes nor goes away under the resident's eyes when this second answer differs or fails.
  const located = useQuery({
    queryKey: ["category-suggestion", typed, locale, confirmed],
    queryFn: () => suggest(confirmed),
    // Asked even when the first answer was too unsure to preselect: the resident may pick that very category.
    enabled: step === "confirm" && confirmed !== undefined && typed.length >= MIN_GUESS_LENGTH,
    staleTime: Infinity,
    retry: false,
  });
  // The team belongs to the category of its own answer: it says nothing about another one.
  const team = step === "confirm" && category && located.data?.category === category ? pick(located.data?.team?.name) : "";

  const send = useMutation({
    mutationFn: () => withDevice(header => {
      const form = new FormData();
      form.append("lat", String(confirmed!.lat));
      form.append("lng", String(confirmed!.lng));
      form.append("locale", locale);
      if (description.trim()) form.append("description", description.trim());
      // The resident was shown the open issues nearby and ticked that this is another one.
      if (similar.length > 0 && duplicateChecked) form.append("separate", "true");
      if (followEmail.trim()) form.append("followEmail", followEmail.trim());
      if (category) form.append("category", category);
      picker.appendTo(form);
      return unwrap(publicApi.POST("/v1/reports", { params: { header }, ...asMultipart(form) }));
    }),
    onSuccess: report => {
      void queryClient.invalidateQueries({ queryKey: ["my-reports"] });
      onSent(report.refCode);
    },
  });

  const coverage = area.data?.municipality ? t("report.location.handledBy", { city: pick(area.data.municipality.name) })
    : area.data ? t("report.location.notCovered") : area.error ? errorText(area.error, t) : t("common.loading");

  const index = stepKeys.indexOf(step);
  function goTo(next: StepKey) {
    setProblem("");
    send.reset();
    // The guess lags the typing by a moment: one made for other words is not offered.
    if (next === "confirm") setOffered(typed === description.trim() ? guessed ?? "" : "");
    setStep(next);
  }
  function next() {
    if (step === "details" && picker.photos.length === 0) return setProblem(t("report.errorPhoto"));
    if (step === "details" && followEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(followEmail.trim())) return setProblem(t("report.errorEmail"));
    if (step === "location" && !confirmed) return setProblem(t(pin ? "report.errorConfirmPin" : "report.errorLocation"));
    goTo(stepKeys[index + 1]);
  }
  function movePin(moved?: Pin) {
    setProblem("");
    setDuplicateChecked(false); // Another place has other reports around it.
    setPin(moved);
  }

  const error = problem || (send.error ? errorText(send.error, t) : "");
  const mustCheckSimilar = nearby.isLoading || (similar.length > 0 && !duplicateChecked);
  return (
    <Dialog title={t("report.title")} onClose={onClose} wide>
      <ol className="stepper">
        {stepKeys.map((key, position) => (
          <li key={key} className={index > position ? "done" : index === position ? "active" : ""} aria-current={key === step ? "step" : undefined}>
            <span>{index > position ? <Icon name="check" size={14}/> : position + 1}</span>{t(`report.steps.${key}`)}
          </li>
        ))}
      </ol>
      <div className="dialog-body">
        {limitReached && <div className="notice warning" role="alert">{t("report.limitReached", { count: quota.data!.limit, time: formatDateTime(quota.data!.resetsAt) })}</div>}
        {step === "details" && (
          <div className="form-stack">
            <div>
              <h3>{t("report.photo.title")}</h3>
              <p className="muted small">{t("report.photo.intro")}</p>
            </div>
            <PhotoPicker picker={picker} label={t("report.photo.inputLabel")}/>
            <label>{t("report.details.more")} <span className="optional">{t("common.optional")}</span>
              <textarea rows={4} maxLength={1000} value={description} onChange={event => setDescription(event.target.value)} placeholder={t("report.details.morePlaceholder")}/>
              <small className="field-hint">{t("report.details.hint")}</small>
            </label>
            {guessed && <p className="category-guess" role="status"><Icon name="spark" size={16}/><span>{tr("report.details.guess", { category: <strong>{t(`category.${guessed}`)}</strong> })}</span></p>}
            <label>{t("report.details.follow")} <span className="optional">{t("common.optional")}</span>
              <input type="email" inputMode="email" autoComplete="email" maxLength={254} value={followEmail} onChange={event => setFollowEmail(event.target.value)} placeholder={t("follow.placeholder")}/>
              <small className="field-hint">{t("report.details.followHint")}</small>
            </label>
            <div className="info-note"><Icon name="shield"/><div><strong>{t("report.photo.privacyTitle")}</strong><p>{t("report.photo.privacyText")}</p></div></div>
          </div>
        )}
        {step === "location" && <LocationStep pin={pin} center={center} coverage={coverage} onChange={movePin}/>}
        {step === "confirm" && confirmed && (
          <ReviewStep photos={picker.photos} description={description.trim()} pin={confirmed} coverage={coverage} similar={similar}
            category={category} onCategory={setPicked} team={team}
            duplicateChecked={duplicateChecked} onDuplicateChecked={setDuplicateChecked} onSupport={onSupport}/>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
      <div className="dialog-footer">
        <button type="button" className="button secondary" disabled={send.isPending} onClick={() => (index > 0 ? goTo(stepKeys[index - 1]) : onClose())}>{t(index > 0 ? "common.back" : "common.cancel")}</button>
        <span className="muted small">{t("report.anonymous")}</span>
        {step === "confirm"
          ? <button className="button primary" disabled={send.isPending || limitReached || mustCheckSimilar} onClick={() => send.mutate()}>{t(send.isPending ? "report.sending" : "report.submit")}</button>
          : <button type="button" className="button primary" disabled={picker.preparing || limitReached} onClick={next}>{t("common.continue")} <Icon name="arrow" size={17}/></button>}
      </div>
    </Dialog>
  );
}
