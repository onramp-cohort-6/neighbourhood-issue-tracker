import { localeCookie, type Locale } from "./config";

/** Remembers the visitor's language so the proxy can redirect to it next time. */
export function saveLocale(locale: Locale) {
  document.cookie = `${localeCookie}=${locale}; path=/; max-age=31536000; samesite=lax`;
}
