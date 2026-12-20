"use client";

import { LocationPicker } from "@/components/map/location-picker";
import { useT } from "@/i18n/provider";
import { municipalities, type Municipality } from "@/lib/issues";
import { DeviceLocation } from "./device-location";
import type { ReportDetails } from "./details-step";

type Props = { details: ReportDetails; onChange: (details: ReportDetails) => void; onSubmit: () => void };

export function LocationStep({ details, onChange, onSubmit }: Props) {
  const t = useT();
  const set = <K extends keyof ReportDetails>(key: K, value: ReportDetails[K]) => onChange({ ...details, [key]: value });
  return (
    <form id="step-form" className="form-stack" onSubmit={event => { event.preventDefault(); onSubmit(); }}>
      <p className="muted">{t("report.location.intro")}</p>
      <label>{t("report.location.municipality")}
        <select value={details.city} onChange={event => set("city", event.target.value as Municipality)}>
          {municipalities.map(item => <option key={item} value={item}>{t(`municipality.${item}`)}</option>)}
        </select>
      </label>
      <label>{t("report.location.street")}<input required maxLength={160} value={details.location} onChange={event => set("location", event.target.value)} placeholder={t("report.location.streetPlaceholder")}/></label>
      <LocationPicker pin={details.pin} municipality={details.city} onChange={pin => set("pin", pin)}/>
      <DeviceLocation pin={details.pin} onLocate={position => set("pin", { ...position, unconfirmed: true })} onConfirm={() => set("pin", details.pin && { lat: details.pin.lat, lng: details.pin.lng })} onDismiss={() => set("pin", undefined)}/>
    </form>
  );
}
