import ar from "./dictionaries/ar.json";
import en from "./dictionaries/en.json";
import fr from "./dictionaries/fr.json";
import type { Locale } from "./config";

/** English is the source of truth: the other languages must provide exactly the same keys. */
export type Dictionary = typeof en;

const dictionaries: Record<Locale, Dictionary> = { en, ar, fr };

export function getDictionary(locale: Locale): Dictionary {
  return dictionaries[locale];
}

type Paths<T, Prefix extends string = ""> = {
  [K in keyof T & string]: T[K] extends string ? `${Prefix}${K}` : Paths<T[K], `${Prefix}${K}.`>;
}[keyof T & string];

export type DictionaryKey = Paths<Dictionary>;
