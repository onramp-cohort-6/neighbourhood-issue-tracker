import { describe, expect, it } from 'vitest';
import { themeColorSchema, updateBrandingBodySchema } from './branding.js';

describe('theme colour', () => {
  it('accepts any #rrggbb colour and stores it in lower case', () => {
    expect(themeColorSchema.parse('#FFFFFF')).toBe('#ffffff');
    expect(themeColorSchema.parse('#1b5e3c')).toBe('#1b5e3c');
  });

  it('refuses anything else', () => {
    for (const value of ['1b5e3c', '#1b5', 'red', '#1b5e3c00', ' #1b5e3c', 'url(x)']) {
      expect(themeColorSchema.safeParse(value).success).toBe(false);
    }
  });

  it('takes null to go back to the default, and no other field', () => {
    expect(updateBrandingBodySchema.parse({ themeColor: null })).toEqual({ themeColor: null });
    expect(updateBrandingBodySchema.safeParse({}).success).toBe(false);
    expect(updateBrandingBodySchema.safeParse({ themeColor: null, logoUrl: 'x' }).success).toBe(
      false,
    );
  });
});
