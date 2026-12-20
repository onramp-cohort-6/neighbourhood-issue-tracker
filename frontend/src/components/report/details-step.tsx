"use client";

import { useT } from "@/i18n/provider";
import { categories, type Category, type Municipality } from "@/lib/issues";
import type { Pin } from "@/components/map/location-picker";

export type ReportDetails = {
  title: string; description: string; category: Category;
  city: Municipality; location: string; pin?: Pin;
};

type StepProps = { details: ReportDetails; onChange: (details: ReportDetails) => void; onSubmit: () => void };

function useDetailSetter({ details, onChange }: Pick<StepProps, "details" | "onChange">) {
  return <K extends keyof ReportDetails>(key: K, value: ReportDetails[K]) => onChange({ ...details, [key]: value });
}

export function DetailsStep(props: StepProps) {
  const t = useT();
  const { details, onSubmit } = props;
  const set = useDetailSetter(props);
  return (
    <form id="step-form" className="form-stack" onSubmit={event => { event.preventDefault(); onSubmit(); }}>
      <label>{t("report.details.title")}<input required maxLength={100} value={details.title} onChange={event => set("title", event.target.value)} placeholder={t("report.details.titlePlaceholder")}/></label>
      <label>{t("report.details.category")}
        <select value={details.category} onChange={event => set("category", event.target.value as Category)}>
          {categories.map(item => <option key={item} value={item}>{t(`category.${item}`)}</option>)}
        </select>
      </label>
      <label>{t("report.details.more")} <span className="optional">{t("common.optional")}</span>
        <textarea rows={3} maxLength={1000} value={details.description} onChange={event => set("description", event.target.value)} placeholder={t("report.details.morePlaceholder")}/>
      </label>
    </form>
  );
}

