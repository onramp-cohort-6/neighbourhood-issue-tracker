"use client";

import { useT } from "@/i18n/provider";
import type { LocalizedText } from "@/lib/api/types";

export type Names = { en: string; ar: string };

export const namesOf = (text?: LocalizedText): Names => ({ en: text?.en ?? "", ar: text?.ar ?? "" });

/** Only the languages that were filled in: the API translates the others itself. */
export function toLocalized({ en, ar }: Names): LocalizedText {
  return { ...(en.trim() && { en: en.trim() }), ...(ar.trim() && { ar: ar.trim() }) };
}

export const hasText = ({ en, ar }: Names) => Boolean(en.trim() || ar.trim());

type Props = { label: string; value: Names; onChange: (value: Names) => void; maxLength: number; multiline?: boolean };

/** One text in English and Arabic. At least one is needed. */
export function LocalizedFields({ label, value, onChange, maxLength, multiline }: Props) {
  const t = useT();
  const field = (language: keyof Names) => {
    const shared = { value: value[language], maxLength, dir: language === "ar" ? "rtl" : "ltr", lang: language } as const;
    return (
      <label>{label} ({t(`language.${language}`)})
        {multiline
          ? <textarea rows={2} {...shared} onChange={event => onChange({ ...value, [language]: event.target.value })}/>
          : <input {...shared} onChange={event => onChange({ ...value, [language]: event.target.value })}/>}
      </label>
    );
  };
  return <>{field("en")}{field("ar")}</>;
}
