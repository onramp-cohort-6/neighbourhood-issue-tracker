/**
 * COLOURS OF A LOGO
 *
 * Reads the main colours of a logo from its pixels, to offer them as the theme colour.
 * Nothing is chosen for the municipality: these are suggestions next to the logo.
 */

type Rgb = [number, number, number];

/** Four bits per channel: close shades count as one colour. */
const STEP = 16;
/** Below this the pixel is see-through background or a soft edge. */
const SOLID = 200;
/** How far apart two suggestions must be (0 to 441), so the list is not five shades of one blue. */
const DISTINCT = 60;
/** A colour covering less of the logo than this is the blend along an edge, not a colour of it. */
const SHARE = 0.01;

export const hexOf = (r: number, g: number, b: number) =>
  `#${[r, g, b].map(part => Math.round(part).toString(16).padStart(2, "0")).join("")}`;

/** 0 for a grey, up to 1 for a pure colour. */
function vividness([r, g, b]: Rgb): number {
  const high = Math.max(r, g, b);
  return high === 0 ? 0 : (high - Math.min(r, g, b)) / high;
}

function distance(a: Rgb, b: Rgb): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/**
 * The main colours of an image, most used first. `pixels` is RGBA, as a canvas gives it.
 * Whites, blacks and greys come last: they are rarely what a logo is known by, and a
 * near-white theme colour would make buttons disappear.
 */
export function dominantColors(pixels: Uint8ClampedArray, limit = 6): string[] {
  const buckets = new Map<number, { count: number; sum: Rgb }>();
  let solid = 0;
  for (let at = 0; at + 3 < pixels.length; at += 4) {
    if (pixels[at + 3] < SOLID) continue;
    solid += 1;
    const r = pixels[at], g = pixels[at + 1], b = pixels[at + 2];
    const key = (Math.floor(r / STEP) << 8) | (Math.floor(g / STEP) << 4) | Math.floor(b / STEP);
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.count += 1;
      bucket.sum[0] += r;
      bucket.sum[1] += g;
      bucket.sum[2] += b;
    } else {
      buckets.set(key, { count: 1, sum: [r, g, b] });
    }
  }

  const colors = [...buckets.values()]
    .filter(bucket => bucket.count >= solid * SHARE)
    .map(({ count, sum }) => ({ count, rgb: sum.map(part => part / count) as Rgb }))
    .map(color => ({ ...color, plain: vividness(color.rgb) < 0.2 }))
    // Colours before greys, then the most used first.
    .sort((a, b) => Number(a.plain) - Number(b.plain) || b.count - a.count);

  const picked: Rgb[] = [];
  for (const { rgb } of colors) {
    if (picked.length === limit) break;
    if (picked.every(other => distance(other, rgb) >= DISTINCT)) picked.push(rgb);
  }
  return picked.map(rgb => hexOf(...rgb));
}
