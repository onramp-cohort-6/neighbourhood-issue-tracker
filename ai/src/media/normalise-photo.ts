import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { PhotoError } from './photo-error.js';

/** Longest edge sent to a model. Larger adds cost and time, not accuracy. */
export const MAX_EDGE = 1568;

/** What the API accepts from residents (JPEG, PNG, WebP), decided from the bytes. */
const ACCEPTED_FORMATS = new Set(['jpeg', 'png', 'webp']);

/** Refuse to decode absurd dimensions: a small file can expand to gigabytes. */
const MAX_INPUT_PIXELS = 50_000_000;

/** Mean brightness (0 to 255) under which a photo shows next to nothing. */
const VERY_DARK_BELOW = 25;

/** Shortest edge under which a photo is a thumbnail, not evidence. */
const VERY_SMALL_BELOW = 200;

export interface NormalisedPhoto {
  /** Upright, at most MAX_EDGE on its longest edge, with no metadata. */
  jpeg: Buffer;
  /** Of `jpeg`: the same picture always gives the same hash. */
  sha256: string;
  width: number;
  height: number;
  /** Hints for the analysis, never a reason to refuse a report. */
  veryDark: boolean;
  verySmall: boolean;
}

/**
 * Makes a resident's photo safe and cheap to send to a model provider.
 *
 * Re-encoding drops everything written inside the file (GPS position, phone model,
 * timestamps), so none of it leaves the server. The picture is turned upright
 * first, because the orientation tag goes with the rest.
 */
export async function normalisePhoto(input: Buffer): Promise<NormalisedPhoto> {
  try {
    const source = sharp(input, { limitInputPixels: MAX_INPUT_PIXELS });
    const { format } = await source.metadata();
    if (!format || !ACCEPTED_FORMATS.has(format)) {
      throw new PhotoError('not_an_image', `format ${format ?? 'unknown'}`);
    }

    const { data, info } = await source
      .rotate()
      .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toBuffer({ resolveWithObject: true });

    const { channels } = await sharp(data).stats();
    const brightness = channels.reduce((sum, channel) => sum + channel.mean, 0) / channels.length;

    return {
      jpeg: data,
      sha256: createHash('sha256').update(data).digest('hex'),
      width: info.width,
      height: info.height,
      veryDark: brightness < VERY_DARK_BELOW,
      verySmall: Math.min(info.width, info.height) < VERY_SMALL_BELOW,
    };
  } catch (error) {
    if (error instanceof PhotoError) throw error;
    // Corrupt, truncated, empty or not a picture at all.
    throw new PhotoError('not_an_image');
  }
}
