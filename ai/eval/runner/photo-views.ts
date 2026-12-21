import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { normalisePhoto } from '../../src/media/normalise-photo.js';

/**
 * ONE PHOTOGRAPH, SEEN TWICE
 *
 * The live checks that compare photos (duplicates, proof of a fix) have no two real
 * photos of one place to work with. They make a second view of a photograph here:
 * the same scene, framed and lit differently. It is the easiest stand-in for "the
 * same place" there can be, and every result made with it says so.
 */
const IMAGES = join(dirname(fileURLToPath(import.meta.url)), '..', 'images');

export const VIEWS = ['whole', 'closer'] as const;
export type View = (typeof VIEWS)[number];

/** The whole frame a little darker, or a closer, brighter, slightly turned crop of its centre. */
export async function seenAs(photo: Buffer, view: View): Promise<Buffer> {
  const upright = await sharp(photo).rotate().toBuffer();
  if (view === 'whole') return sharp(upright).modulate({ brightness: 0.85 }).jpeg().toBuffer();
  const { width = 1200, height = 900 } = await sharp(upright).metadata();
  return sharp(upright)
    .extract({
      left: Math.round(width * 0.15),
      top: Math.round(height * 0.15),
      width: Math.round(width * 0.7),
      height: Math.round(height * 0.7),
    })
    .rotate(3, { background: '#808080' })
    .modulate({ brightness: 1.15 })
    .jpeg()
    .toBuffer();
}

/**
 * A photo of eval/images ready for a model, as the service would send it. Asked for
 * as `<path>` or `<path>#<view>`.
 */
export async function loadEvalPhoto(reference: string): Promise<Buffer> {
  const [path, view] = reference.split('#') as [string, View | undefined];
  const original = await readFile(join(IMAGES, path));
  return (await normalisePhoto(view ? await seenAs(original, view) : original)).jpeg;
}
