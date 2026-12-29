"use client";

import { createContext, Fragment, useContext, useMemo } from "react";
import { directions, intlLocales, type Locale } from "./config";
import type { LocalizedText } from "@/lib/api/types";
import type { Dictionary, DictionaryKey } from "./dictionaries";

type Params = Record<string, string | number>;

export type Translate = (key: DictionaryKey, params?: Params) => string;
type TranslateRich = (key: DictionaryKey, nodes: Record<string, React.ReactNode>) => React.ReactNode;

type I18n = {
  locale: Locale;
  dir: "ltr" | "rtl";
  t: Translate;
  /** Like `t`, but `{name}` placeholders are replaced by React nodes (for bold text, links, ...). */
  tr: TranslateRich;
  /** The version of an API text in the active language, or else in the best other one there is. */
  pick: (text: LocalizedText | null | undefined) => string;
  formatDate: (iso: string) => string;
  formatDateTime: (iso: string) => string;
  formatNumber: (value: number) => string;
  /** Prefixes an app path with the active locale. */
  href: (path: string) => string;
};

const I18nContext = createContext<I18n | null>(null);

function lookup(dictionary: Dictionary, key: string): string {
  let node: unknown = dictionary;
  for (const part of key.split(".")) node = (node as Record<string, unknown> | undefined)?.[part];
  return typeof node === "string" ? node : key;
}

export function I18nProvider({ locale, dictionary, children }: { locale: Locale; dictionary: Dictionary; children: React.ReactNode }) {
  const value = useMemo<I18n>(() => {
    const intl = intlLocales[locale];
    const date = new Intl.DateTimeFormat(intl, { month: "short", day: "numeric" });
    const dateTime = new Intl.DateTimeFormat(intl, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    const number = new Intl.NumberFormat(intl);
    const t: Translate = (key, params) =>
      lookup(dictionary, key).replace(/\{(\w+)\}/g, (match, name: string) => (name in (params ?? {}) ? String(params![name]) : match));
    const tr: TranslateRich = (key, nodes) =>
      lookup(dictionary, key)
        .split(/(\{\w+\})/)
        .map((part, index) => {
          const name = /^\{(\w+)\}$/.exec(part)?.[1];
          return <Fragment key={index}>{name && name in nodes ? nodes[name] : part}</Fragment>;
        });
    return {
      locale,
      dir: directions[locale],
      t,
      tr,
      pick: text => (text ? text[locale] || text.en || Object.values(text).find(Boolean) || "" : ""),
      formatDate: iso => date.format(new Date(iso)),
      formatDateTime: iso => dateTime.format(new Date(iso)),
      formatNumber: number.format,
      href: path => `/${locale}${path}`,
    };
  }, [locale, dictionary]);
  return <I18nContext value={value}>{children}</I18nContext>;
}

export function useI18n(): I18n {
  const context = useContext(I18nContext);
  if (!context) throw new Error("useI18n must be used inside <I18nProvider>.");
  return context;
}

/** Shorthand for components that only need `t`. */
export function useT() {
  return useI18n().t;
}

