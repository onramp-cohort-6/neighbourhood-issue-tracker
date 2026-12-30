"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BrandMark } from "@/components/theme/brand-mark";
import { Icon } from "@/components/ui/icon";
import { useBranding, type Branding } from "@/hooks/use-branding";
import { useI18n } from "@/i18n/provider";
import { asMultipart, staffApi } from "@/lib/api/client";
import { errorText, unwrap } from "@/lib/api/errors";
import { PhotoError, photoTypes, prepareLogo } from "@/lib/photo";
import { DEFAULT_BRAND, brandVariables, isHexColor } from "@/lib/theme";
import { LogoColors } from "./logo-colors";

/** Ready colours, for those who do not want to pick one by hand. Any colour is allowed. */
const presets = ["#1b5e3c", "#0f766e", "#1d4ed8", "#4338ca", "#7c3aed", "#be185d", "#b91c1c", "#c2410c", "#a16207", "#334155"];

type Props = { platform: boolean; municipalityId: string; cityName: string; onToast: (message: string) => void };

/**
 * The logo and the colour of a municipality (its manager) or of the platform (the master
 * administrator). The preview on the right shows the colour before it is saved.
 */
export function BrandingSettings({ platform, municipalityId, cityName, onToast }: Props) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const saved = useBranding(platform ? null : municipalityId);
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const color = draft ?? saved.themeColor ?? DEFAULT_BRAND;
  const valid = isHexColor(color);
  const base = platform ? "/v1/admin/branding" : "/v1/staff/branding";

  function done(message: string) {
    setProblem("");
    setDraft(null);
    onToast(message);
    return queryClient.invalidateQueries({ queryKey: [platform ? "branding" : "municipalities"] });
  }
  const fail = (error: unknown) => setProblem(error instanceof PhotoError ? t(`photo.error.${error.code}`) : errorText(error, t));

  const saveColor = useMutation({
    mutationFn: (themeColor: string | null): Promise<Branding> => unwrap(staffApi.PATCH(base, { body: { themeColor } })),
    onSuccess: () => done(t("settings.colorSaved")),
    onError: fail,
  });
  const saveLogo = useMutation({
    mutationFn: async (file: File): Promise<Branding> => {
      const form = new FormData();
      form.append("photos", await prepareLogo(file), "logo.png");
      return unwrap(staffApi.PUT(`${base}/logo`, asMultipart(form)));
    },
    onSuccess: () => done(t("settings.logoSaved")),
    onError: fail,
  });
  const removeLogo = useMutation({
    mutationFn: (): Promise<Branding> => unwrap(staffApi.DELETE(`${base}/logo`)),
    onSuccess: () => done(t("settings.logoRemoved")),
    onError: fail,
  });
  const busy = saveColor.isPending || saveLogo.isPending || removeLogo.isPending;

  return (
    <>
      <section className="page-heading">
        <div>
          <h1>{t("settings.title")}</h1>
          <p>{platform ? t("settings.platformText") : t("settings.municipalityText", { city: cityName })}</p>
        </div>
      </section>
      {problem && <div className="notice warning" role="alert"><Icon name="alert"/><p>{problem}</p></div>}

      <div className="settings-grid">
        <div className="settings-forms">
          <section className="panel">
            <div className="panel-header"><h2><Icon name="image" size={18}/> {t("settings.logo")}</h2></div>
            <div className="panel-body form-stack">
              <p className="muted">{t("settings.logoHint")}</p>
              <div className="logo-row">
                <span className="logo-frame"><BrandMark logoUrl={saved.logoUrl} size={64}/></span>
                <div className="inline-actions">
                  <label className="button secondary file-button">
                    <Icon name="camera" size={17}/>{t(saved.logoUrl ? "settings.replaceLogo" : "settings.uploadLogo")}
                    <input type="file" className="sr-only" accept={photoTypes} disabled={busy} onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) saveLogo.mutate(file); }}/>
                  </label>
                  {saved.logoUrl && <button type="button" className="button danger" disabled={busy} onClick={() => removeLogo.mutate()}><Icon name="trash" size={17}/>{t("settings.removeLogo")}</button>}
                </div>
              </div>
            </div>
          </section>

          <section className="panel">
            <div className="panel-header"><h2><Icon name="palette" size={18}/> {t("settings.color")}</h2></div>
            <form className="panel-body form-stack" onSubmit={event => { event.preventDefault(); if (valid) saveColor.mutate(color.toLowerCase()); }}>
              <p className="muted">{t("settings.colorHint")}</p>
              {saved.logoUrl && <LogoColors logoUrl={saved.logoUrl} color={color} onPick={setDraft}/>}
              <strong>{t("settings.readyColors")}</strong>
              <div className="swatches" role="group" aria-label={t("settings.readyColors")}>
                {presets.map(preset => (
                  <button key={preset} type="button" className="swatch" style={{ background: preset }} aria-label={preset} aria-pressed={color.toLowerCase() === preset} onClick={() => setDraft(preset)}/>
                ))}
              </div>
              <div className="color-row">
                <input type="color" aria-label={t("settings.pickColor")} value={valid ? color : DEFAULT_BRAND} onChange={event => setDraft(event.target.value)}/>
                <label className="sr-only" htmlFor="brand-hex">{t("settings.hex")}</label>
                <input id="brand-hex" dir="ltr" spellCheck={false} maxLength={7} value={color} onChange={event => setDraft(event.target.value.trim())} aria-invalid={!valid}/>
              </div>
              {!valid && <p className="form-error">{t("settings.hexError")}</p>}
              <div className="inline-actions">
                <button type="submit" className="button primary" disabled={busy || !valid || draft === null}>{t("settings.saveColor")}</button>
                {draft !== null && <button type="button" className="button secondary" disabled={busy} onClick={() => setDraft(null)}>{t("common.cancel")}</button>}
                {saved.themeColor && <button type="button" className="text-button" disabled={busy} onClick={() => saveColor.mutate(null)}>{t("settings.resetColor")}</button>}
              </div>
            </form>
          </section>
        </div>

        {/* The preview carries its own colour variables, so the rest of the page keeps the saved colour. */}
        <section className="panel brand-preview" style={valid ? (brandVariables(color) as React.CSSProperties) : undefined} aria-label={t("settings.preview")}>
          <div className="panel-header"><h2>{t("settings.preview")}</h2></div>
          <div className="panel-body form-stack">
            <div className="brand"><BrandMark logoUrl={saved.logoUrl}/><span className="brand-text"><strong>{t("brand.name")}</strong><small>{platform ? t("brand.tagline") : cityName}</small></span></div>
            <div className="nav-link active"><Icon name="home"/><span>{t("nav.overview")}</span></div>
            <div className="inline-actions">
              <span className="button primary">{t("heading.report")} <Icon name="plus" size={17}/></span>
              <span className="button secondary">{t("issue.support")} <Icon name="heart" size={17}/></span>
            </div>
            <div className="stat-card"><span className="stat-icon"><Icon name="list" size={21}/></span><div><strong>128</strong><span>{t("overview.stats.reported.label")}</span></div></div>
            <p className="muted small">{t("settings.previewHint")}</p>
          </div>
        </section>
      </div>
    </>
  );
}
