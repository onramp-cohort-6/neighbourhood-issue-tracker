import type { LocalizedText } from './locale.js';

/** What the public API returns about a municipality. Never includes db_ref. */
export interface MunicipalitySummary {
  id: string;
  slug: string;
  name: LocalizedText;
}
