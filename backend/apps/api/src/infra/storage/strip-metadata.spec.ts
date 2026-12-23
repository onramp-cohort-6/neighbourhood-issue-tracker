import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { stripMetadata } from './strip-metadata.js';

const ascii = (text: string) => Buffer.from(text, 'latin1');
const u16 = (value: number) => Buffer.from([value >> 8, value & 0xff]);
const u32 = (value: number) => {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(value);
  return out;
};

/** One JPEG segment: marker, length, payload. */
const segment = (marker: number, payload: Buffer) =>
  Buffer.concat([Buffer.from([0xff, marker]), u16(payload.length + 2), payload]);

/** An EXIF block with an orientation and a GPS pointer, in either byte order. */
function exif(orientation: number, little: boolean): Buffer {
  const n16 = (value: number) => (little ? Buffer.from([value & 0xff, value >> 8]) : u16(value));
  const n32 = (value: number) => {
    const out = Buffer.alloc(4);
    if (little) out.writeUInt32LE(value);
    else out.writeUInt32BE(value);
    return out;
  };
  const entry = (tag: number, type: number, value: Buffer) =>
    Buffer.concat([
      n16(tag),
      n16(type),
      n32(1),
      Buffer.concat([value, Buffer.alloc(4)]).subarray(0, 4),
    ]);
  return Buffer.concat([
    ascii('Exif\0\0'),
    ascii(little ? 'II' : 'MM'),
    n16(42),
    n32(8),
    n16(2),
    entry(0x0112, 3, n16(orientation)),
    entry(0x8825, 4, n32(999)), // GPS IFD pointer
    n32(0),
    ascii('GPS 33.8938N 35.5018E secret-serial-123'),
  ]);
}

const JFIF = segment(0xe0, ascii('JFIF\0\x01\x01\0\0\x01\0\x01\0\0'));
const ICC = segment(0xe2, ascii('ICC_PROFILE\0colour'));
const QUANT = segment(0xdb, Buffer.alloc(65, 1));
const SCAN = Buffer.concat([
  segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])),
  // Compressed data with a stuffed FF00, a restart marker and a fill byte inside.
  Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0xff, 0x00, 0x78]),
]);
const SOI = Buffer.from([0xff, 0xd8]);
const EOI = Buffer.from([0xff, 0xd9]);

function jpeg(orientation: number, little = false): Buffer {
  return Buffer.concat([
    SOI,
    JFIF,
    segment(0xe1, exif(orientation, little)),
    segment(0xe1, ascii('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>owner: Mariam</x:xmpmeta>')),
    ICC,
    segment(0xed, ascii('Photoshop 3.0\0IPTC city')),
    segment(0xfe, ascii('a comment')),
    QUANT,
    SCAN,
    EOI,
    ascii('ftypmp4 a video appended by the camera'),
  ]);
}

describe('stripMetadata', () => {
  it('removes EXIF, XMP, IPTC, comments and appended data from a JPEG, and keeps the picture', () => {
    const clean = stripMetadata(jpeg(1), 'image/jpeg');

    expect(clean.equals(Buffer.concat([SOI, JFIF, ICC, QUANT, SCAN, EOI]))).toBe(true);
    const text = clean.toString('latin1');
    for (const secret of ['GPS', 'secret-serial', 'Mariam', 'IPTC', 'comment', 'video']) {
      expect(text).not.toContain(secret);
    }
  });

  it.each([
    [6, false],
    [3, true],
  ])(
    'keeps which way up a JPEG is (orientation %i), and nothing else of the EXIF',
    (way, little) => {
      const clean = stripMetadata(jpeg(way, little), 'image/jpeg');

      const kept = Buffer.concat([
        ascii('Exif\0\0MM'),
        Buffer.from([0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, way, 0, 0, 0, 0, 0, 0]),
      ]);
      expect(
        clean.equals(Buffer.concat([SOI, JFIF, segment(0xe1, kept), ICC, QUANT, SCAN, EOI])),
      ).toBe(true);
      expect(clean.toString('latin1')).not.toContain('GPS');
      // Stripping what is already clean changes nothing.
      expect(stripMetadata(clean, 'image/jpeg').equals(clean)).toBe(true);
    },
  );

  it('removes EXIF, text and the time from a PNG', () => {
    const chunk = (type: string, data: Buffer) =>
      Buffer.concat([u32(data.length), ascii(type), data, u32(0)]);
    const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const header = chunk('IHDR', Buffer.alloc(13, 1));
    const colour = chunk('iCCP', ascii('profile'));
    const pixels = chunk('IDAT', deflateSync(Buffer.alloc(8)));
    const end = chunk('IEND', Buffer.alloc(0));
    const png = Buffer.concat([
      signature,
      header,
      chunk('eXIf', ascii('MM GPS 33.89')),
      colour,
      chunk('tEXt', ascii('Author\0Mariam')),
      chunk('iTXt', ascii('XML:com.adobe.xmp\0\0\0\0\0<xmp/>')),
      chunk('zTXt', ascii('Comment\0\0x')),
      chunk('tIME', Buffer.alloc(7)),
      pixels,
      end,
      ascii('trailing data'),
    ]);

    const clean = stripMetadata(png, 'image/png');
    expect(clean.equals(Buffer.concat([signature, header, colour, pixels, end]))).toBe(true);
  });

  it('removes EXIF and XMP from a WebP and corrects its header', () => {
    const chunk = (type: string, data: Buffer) => {
      const size = Buffer.alloc(4);
      size.writeUInt32LE(data.length);
      return Buffer.concat([ascii(type), size, data, Buffer.alloc(data.length % 2)]);
    };
    const riff = (...chunks: Buffer[]) => {
      const body = Buffer.concat([ascii('WEBP'), ...chunks]);
      const size = Buffer.alloc(4);
      size.writeUInt32LE(body.length);
      return Buffer.concat([ascii('RIFF'), size, body]);
    };
    const vp8x = (flags: number) => chunk('VP8X', Buffer.from([flags, 0, 0, 0, 9, 0, 0, 9, 0, 0]));
    const pixels = chunk('VP8 ', Buffer.alloc(7, 3)); // odd size: padded
    const webp = riff(
      vp8x(0x20 | 0x08 | 0x04), // ICC + EXIF + XMP
      chunk('ICCP', ascii('profile!')),
      pixels,
      chunk('EXIF', ascii('MM GPS 33.89')),
      chunk('XMP ', ascii('<xmp>Mariam</xmp>')),
    );

    const clean = stripMetadata(webp, 'image/webp');
    expect(clean.equals(riff(vp8x(0x20), chunk('ICCP', ascii('profile!')), pixels))).toBe(true);
  });

  it('returns a file it cannot follow unchanged', () => {
    const cut = jpeg(6).subarray(0, 40);
    expect(stripMetadata(cut, 'image/jpeg')).toBe(cut);
    const notPng = ascii('not a png at all');
    expect(stripMetadata(notPng, 'image/png')).toBe(notPng);
    const notWebp = ascii('RIFF____WAVEfmt ');
    expect(stripMetadata(notWebp, 'image/webp')).toBe(notWebp);
  });
});
