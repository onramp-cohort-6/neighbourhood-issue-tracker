/**
 * COLOURS FROM ONE BRAND COLOUR
 *
 * A municipality picks any colour. The site uses it as-is for filled things (buttons, the
 * active page) and works out here what keeps the rest readable: the text that goes on it,
 * and a version of it dark or light enough to be text on a page.
 */

export const DEFAULT_BRAND = "#1b5e3c";
/** The card backgrounds of the two modes (see styles/tokens.css). */
const LIGHT_SURFACE = "#ffffff";
const DARK_SURFACE = "#161d19";
const DARK_TEXT = "#14211b";
const READABLE = 4.5;

type Rgb = [number, number, number];

export const isHexColor = (value: unknown): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

function toRgb(hex: string): Rgb {
  return [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)) as Rgb;
}

function toHex(rgb: Rgb): string {
  return `#${rgb.map(part => Math.round(part).toString(16).padStart(2, "0")).join("")}`;
}

/** Relative luminance, 0 (black) to 1 (white), as WCAG defines it. */
function luminance(hex: string): number {
  const [r, g, b] = toRgb(hex).map(part => {
    const value = part / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

function mix(hex: string, towards: string, amount: number): string {
  const from = toRgb(hex);
  const to = toRgb(towards);
  return toHex(from.map((part, index) => part + (to[index] - part) * amount) as Rgb);
}

/** White or dark text, whichever reads better on the colour. */
export function textOn(hex: string): string {
  return contrast(hex, "#ffffff") >= contrast(hex, DARK_TEXT) ? "#ffffff" : DARK_TEXT;
}

/** The colour, moved towards black or white just far enough to be readable text on `surface`. */
export function readableOn(hex: string, surface: string): string {
  const towards = luminance(surface) > 0.5 ? "#000000" : "#ffffff";
  for (let amount = 0; amount <= 1; amount += 0.05) {
    const candidate = mix(hex, towards, amount);
    if (contrast(candidate, surface) >= READABLE) return candidate;
  }
  return towards;
}

/** The CSS variables a brand colour sets on the page. Anything that is not a colour gives the default. */
export function brandVariables(color: string | null | undefined): Record<string, string> {
  const brand = isHexColor(color) ? color.toLowerCase() : DEFAULT_BRAND;
  return {
    "--brand": brand,
    "--on-brand": textOn(brand),
    "--brand-ink-light": readableOn(brand, LIGHT_SURFACE),
    "--brand-ink-dark": readableOn(brand, DARK_SURFACE),
  };
}
