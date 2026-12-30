import { z } from 'zod';
import { brandingSchema, type Branding } from './branding.js';
import { localizedTextSchema, type LocalizedText } from './locale.js';

/** What the public API returns about a municipality. Never includes db_ref. */
export interface MunicipalitySummary {
  id: string;
  slug: string;
  name: LocalizedText;
}

export const municipalitySummarySchema = z.object({
  id: z.string().describe('Stable ID. Use it to refer to the municipality in other calls.'),
  slug: z.string().describe('Short name for URLs.'),
  name: localizedTextSchema.describe(
    'Name by language code. Any language may be missing: show the user language or fall back.',
  ),
});

/** A municipality in the public list: the summary plus how it presents itself. */
export const municipalityListItemSchema = municipalitySummarySchema.extend({
  branding: brandingSchema.describe('Its logo and colour, chosen by its manager.'),
});
export interface MunicipalityListItem extends MunicipalitySummary {
  branding: Branding;
}
