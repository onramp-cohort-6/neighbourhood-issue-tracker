import type { PhotoContentType } from '@nit/shared';
import sharp, { type Sharp } from 'sharp';

/** Longest side of a stored photo: sharp on any screen, a tenth of a phone's file. */
export const PHOTO_MAX_SIDE = 2048;
/** Longest side of a thumbnail. */
export const THUMBNAIL_MAX_SIDE = 400;
/** A small file can unpack to a huge image and exhaust the memory: refused above this. */
const MAX_PIXELS = 120_000_000;

const ENCODE: Record<PhotoContentType, (image: Sharp) => Sharp> = {
  'image/jpeg': (image) => image.jpeg({ quality: 82 }),
  'image/png': (image) => image.png(),
  'image/webp': (image) => image.webp({ quality: 82 }),
};

/** Upright (the orientation is applied to the pixels) and at most `side` long. */
function fitted(bytes: Buffer, side: number): Sharp {
  return sharp(bytes, { limitInputPixels: MAX_PIXELS })
    .rotate()
    .resize(side, side, { fit: 'inside', withoutEnlargement: true });
}

/**
 * A photo ready to serve and its thumbnail. A photo that is small enough is returned as
 * it is, not compressed again. Throws when the bytes are not a readable image.
 */
export async function resizePhoto(
  bytes: Buffer,
  contentType: PhotoContentType,
): Promise<{ photo: Buffer; thumbnail: Buffer }> {
  const { width, height } = await sharp(bytes, { limitInputPixels: MAX_PIXELS }).metadata();
  const photo =
    Math.max(width, height) > PHOTO_MAX_SIDE
      ? await ENCODE[contentType](fitted(bytes, PHOTO_MAX_SIDE)).toBuffer()
      : bytes;
  const thumbnail = await fitted(photo, THUMBNAIL_MAX_SIDE).webp({ quality: 75 }).toBuffer();
  return { photo, thumbnail };
}
