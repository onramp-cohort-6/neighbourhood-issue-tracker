import type { PhotoContentType } from '@nit/shared';

/**
 * Removes what a photo says about who took it and where: EXIF (GPS position, device,
 * serial number, owner name, time), XMP, IPTC, comments, and anything appended after
 * the image (a "motion photo" carries a video there).
 *
 * Residents report anonymously and their photos are public on the map, so none of this
 * may be stored. What is needed to show the picture right is kept: the pixels, the
 * colour profile and, for a JPEG, which way up it is.
 *
 * Rewrites the container only; the image data is not decoded or recompressed. A file it
 * cannot follow to the end is returned unchanged, so an odd but valid photo still uploads.
 */
export function stripMetadata(bytes: Buffer, contentType: PhotoContentType): Buffer {
  try {
    if (contentType === 'image/jpeg') return stripJpeg(bytes);
    if (contentType === 'image/png') return stripPng(bytes);
    return stripWebp(bytes);
  } catch {
    return bytes;
  }
}

class Malformed extends Error {}

function need(condition: boolean): asserts condition {
  if (!condition) throw new Malformed();
}

// ---------------------------------------------------------------------------- JPEG

const SOI = 0xd8;
const EOI = 0xd9;
const SOS = 0xda;
const APP0 = 0xe0;
/** Kept: JFIF (APP0), the colour profile (APP2) and Adobe's colour transform (APP14). */
const KEPT_APP = new Set([0xe0, 0xe2, 0xee]);
const COMMENT = 0xfe;
const EXIF_HEADER = Buffer.from('Exif\0\0', 'latin1');

function stripJpeg(bytes: Buffer): Buffer {
  need(bytes.length > 4 && bytes[0] === 0xff && bytes[1] === SOI);
  const head: Buffer[] = [];
  const body: Buffer[] = [];
  let orientation: number | null = null;
  let leading = true;
  let at = 2;

  for (;;) {
    need(at + 1 < bytes.length && bytes[at] === 0xff);
    // Fill bytes before a marker are allowed.
    while (bytes[at + 1] === 0xff) {
      at += 1;
      need(at + 1 < bytes.length);
    }
    const marker = bytes[at + 1]!;
    if (marker === EOI) {
      body.push(Buffer.from([0xff, EOI]));
      break; // Whatever follows the image is dropped.
    }
    need(at + 3 < bytes.length);
    const length = bytes.readUInt16BE(at + 2);
    const end = at + 2 + length;
    need(length >= 2 && end <= bytes.length);
    const segment = bytes.subarray(at, end);

    const isApp = marker >= 0xe0 && marker <= 0xef;
    if (marker === 0xe1 && segment.subarray(4, 10).equals(EXIF_HEADER)) {
      orientation ??= exifOrientation(segment.subarray(10));
    }
    const keep = isApp ? KEPT_APP.has(marker) : marker !== COMMENT;
    if (keep) (leading && marker === APP0 ? head : body).push(segment);
    if (marker !== APP0) leading = false;
    at = end;

    if (marker === SOS) {
      // Compressed data: runs to the next real marker (not a stuffed 00 or a restart).
      const start = at;
      for (;;) {
        need(at + 1 < bytes.length);
        const next = bytes[at + 1]!;
        if (bytes[at] === 0xff && next !== 0x00 && !(next >= 0xd0 && next <= 0xd7)) {
          if (next !== 0xff) break;
        }
        at += 1;
      }
      body.push(bytes.subarray(start, at));
    }
  }

  return Buffer.concat([
    Buffer.from([0xff, SOI]),
    ...head,
    ...(orientation === null ? [] : [orientationSegment(orientation)]),
    ...body,
  ]);
}

const ORIENTATION_TAG = 0x0112;

/** The Orientation of an EXIF block when it turns or mirrors the picture (2 to 8). */
function exifOrientation(tiff: Buffer): number | null {
  if (tiff.length < 14) return null;
  const order = tiff.toString('latin1', 0, 2);
  if (order !== 'II' && order !== 'MM') return null;
  const little = order === 'II';
  const u16 = (offset: number) => (little ? tiff.readUInt16LE(offset) : tiff.readUInt16BE(offset));
  const u32 = (offset: number) => (little ? tiff.readUInt32LE(offset) : tiff.readUInt32BE(offset));
  const ifd = u32(4);
  if (ifd + 2 > tiff.length) return null;
  const entries = u16(ifd);
  for (let index = 0; index < entries; index += 1) {
    const entry = ifd + 2 + index * 12;
    if (entry + 12 > tiff.length) return null;
    if (u16(entry) !== ORIENTATION_TAG) continue;
    const value = u16(entry + 8);
    return value >= 2 && value <= 8 ? value : null;
  }
  return null;
}

/** A minimal EXIF block that holds the orientation and nothing else. */
function orientationSegment(orientation: number): Buffer {
  const tiff = Buffer.from([
    0x4d,
    0x4d,
    0x00,
    0x2a,
    0x00,
    0x00,
    0x00,
    0x08, // big-endian TIFF, first IFD at 8
    0x00,
    0x01, // one entry
    0x01,
    0x12,
    0x00,
    0x03,
    0x00,
    0x00,
    0x00,
    0x01,
    0x00,
    orientation,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00, // no next IFD
  ]);
  const header = Buffer.alloc(4);
  header.writeUInt16BE(0xffe1, 0);
  header.writeUInt16BE(2 + EXIF_HEADER.length + tiff.length, 2);
  return Buffer.concat([header, EXIF_HEADER, tiff]);
}

// ----------------------------------------------------------------------------- PNG

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** EXIF, the three kinds of text (where XMP and comments live) and the time of the last change. */
const PNG_DROPPED = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);

function stripPng(bytes: Buffer): Buffer {
  need(bytes.subarray(0, 8).equals(PNG_SIGNATURE));
  const kept: Buffer[] = [PNG_SIGNATURE];
  let at = 8;
  for (;;) {
    need(at + 12 <= bytes.length);
    const end = at + 12 + bytes.readUInt32BE(at);
    need(end <= bytes.length);
    const type = bytes.toString('latin1', at + 4, at + 8);
    if (!PNG_DROPPED.has(type)) kept.push(bytes.subarray(at, end));
    at = end;
    if (type === 'IEND') return Buffer.concat(kept);
  }
}

// ---------------------------------------------------------------------------- WebP

const WEBP_DROPPED = new Set(['EXIF', 'XMP ']);
/** Bits of the VP8X header that announce an EXIF and an XMP chunk. */
const VP8X_METADATA_FLAGS = 0x08 | 0x04;

function stripWebp(bytes: Buffer): Buffer {
  need(bytes.length >= 12 && bytes.toString('latin1', 0, 4) === 'RIFF');
  need(bytes.toString('latin1', 8, 12) === 'WEBP');
  const total = Math.min(bytes.length, 8 + bytes.readUInt32LE(4));
  const kept: Buffer[] = [];
  let at = 12;
  while (at < total) {
    need(at + 8 <= total);
    const size = bytes.readUInt32LE(at + 4);
    const end = at + 8 + size + (size % 2);
    need(end <= total + 1);
    const type = bytes.toString('latin1', at, at + 4);
    if (!WEBP_DROPPED.has(type)) {
      const chunk = Buffer.from(bytes.subarray(at, Math.min(end, total)));
      if (type === 'VP8X' && size >= 1) chunk[8] = chunk[8]! & ~VP8X_METADATA_FLAGS;
      kept.push(chunk);
    }
    at = end;
  }
  const body = Buffer.concat(kept);
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'latin1');
  header.writeUInt32LE(4 + body.length, 4);
  header.write('WEBP', 8, 'latin1');
  return Buffer.concat([header, body]);
}
