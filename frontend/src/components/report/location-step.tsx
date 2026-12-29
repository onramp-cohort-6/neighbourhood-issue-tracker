"use client";

import { LocationPicker, type Pin } from "@/components/map/location-picker";
import { useT } from "@/i18n/provider";
import type { LatLng } from "@/lib/geo";
import { DeviceLocation } from "./device-location";

type Props = {
  pin?: Pin;
  /** Where the map opens before there is a pin. */
  center?: LatLng;
  /** Which municipality handles the pin, or why that is not known. */
  coverage: string;
  onChange: (pin?: Pin) => void;
};

export function LocationStep({ pin, center, coverage, onChange }: Props) {
  const t = useT();
  return (
    <div className="form-stack">
      <p className="muted">{t("report.location.intro")}</p>
      <LocationPicker pin={pin} center={center} onChange={onChange}/>
      <DeviceLocation pin={pin} onLocate={position => onChange({ ...position, unconfirmed: true })} onConfirm={() => pin && onChange({ lat: pin.lat, lng: pin.lng })} onDismiss={() => onChange(undefined)}/>
      {pin && !pin.unconfirmed && <p className="small" role="status">{coverage}</p>}
    </div>
  );
}
