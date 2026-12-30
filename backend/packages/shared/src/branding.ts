import { z } from 'zod';

/**
 * BRANDING
 *
 * A municipality shows its own logo and colour to its residents and staff; the platform
 * has its own for the sign-in page and the platform admin. Only a colour and a logo are
 * stored: the apps derive every shade (hover, soft backgrounds, dark mode) from the one
 * colour, and pick readable text for it themselves, so any colour is accepted.
 */

/** A logo is small: the apps shrink it before sending. */
export const LOGO_MAX_BYTES = 1024 * 1024;

export const themeColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/)
  .transform((value) => value.toLowerCase())
  .meta({ description: 'A colour as `#rrggbb`.', example: '#1b5e3c' });

export const brandingSchema = z.object({
  themeColor: z
    .string()
    .nullable()
    .describe('`#rrggbb`, or null: use the default colour of the app.'),
  logoUrl: z
    .string()
    .nullable()
    .describe(
      'A signed link to the logo, to use as-is in an <img> tag; it works for one hour. Null: show the default mark.',
    ),
});
export type Branding = z.infer<typeof brandingSchema>;

export const updateBrandingBodySchema = z.strictObject({
  themeColor: themeColorSchema.nullable().describe('Null goes back to the default colour.'),
});
export type UpdateBrandingBody = z.infer<typeof updateBrandingBodySchema>;
