import { CORE_LOCALES } from '@nit/shared';
import { z } from 'zod';

/**
 * Text in the three core languages, as the backend's `localizedTextSchema` describes
 * it: any language may be missing, at least one is there, none is empty.
 *
 * Written again here, with this service's own copy of zod, for the optional endpoints,
 * whose schemas this service keeps itself. The maximum given must be the contract's
 * (2 000 characters) wherever the backend sends the text. The contract's own schema is
 * still what the three v1 endpoints are checked with.
 */
export function localizedSchema(maxLength: number) {
  const text = z.string().trim().min(1).max(maxLength);
  return z
    .object({ en: text.optional(), ar: text.optional(), fr: text.optional() })
    .refine((value) => CORE_LOCALES.some((locale) => value[locale] !== undefined), {
      message: 'At least one language is required',
    });
}
export type Localized = z.infer<ReturnType<typeof localizedSchema>>;
