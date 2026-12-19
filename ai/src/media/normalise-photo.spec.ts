import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { MAX_EDGE, normalisePhoto } from './normalise-photo.js';
import { PhotoError } from './photo-error.js';

type Format = 'jpeg' | 'png' | 'webp' | 'gif';

function picture(width: number, height: number, grey = 128, format: Format = 'jpeg') {
  return sharp({
    create: { width, height, channels: 3, background: { r: grey, g: grey, b: grey } },
  })
    .toFormat(format)
    .toBuffer();
}

/** A phone photo as it arrives: where it was taken and with what, written inside the file. */
function taggedPhoto() {
  return sharp({ create: { width: 64, height: 48, channels: 3, background: '#808080' } })
    .withExif({
      IFD0: { Make: 'ResidentPhone' },
      IFD3: {
        GPSLatitudeRef: 'N',
        GPSLatitude: '33/1 58/1 5160/100',
        GPSLongitudeRef: 'E',
        GPSLongitude: '35/1 38/1 240/100',
      },
    })
    .jpeg()
    .toBuffer();
}

async function reasonOf(work: Promise<unknown>): Promise<string> {
  const error = await work.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(PhotoError);
  return (error as PhotoError).reason;
}

describe('normalisePhoto', () => {
  it('removes where and with what the photo was taken', async () => {
    const original = await taggedPhoto();
    const before = await sharp(original).metadata();
    // The fixture must really carry the tags, or the test below proves nothing.
    expect(before.exif).toBeDefined();
    expect(original.includes(Buffer.from('ResidentPhone'))).toBe(true);

    const { jpeg } = await normalisePhoto(original);

    expect((await sharp(jpeg).metadata()).exif).toBeUndefined();
    expect(jpeg.includes(Buffer.from('ResidentPhone'))).toBe(false);
  });

  it.each<[Format]>([['jpeg'], ['png'], ['webp']])('turns a %s into a JPEG', async (format) => {
    const { jpeg } = await normalisePhoto(await picture(80, 60, 128, format));
    expect((await sharp(jpeg).metadata()).format).toBe('jpeg');
  });

  it.each([
    ['landscape', 4000, 3000, MAX_EDGE, 1176],
    ['portrait', 3000, 4000, 1176, MAX_EDGE],
  ])('shrinks a large %s photo to the longest edge allowed', async (_case, w, h, outW, outH) => {
    const result = await normalisePhoto(await picture(w, h));
    expect([result.width, result.height]).toEqual([outW, outH]);
    const stored = await sharp(result.jpeg).metadata();
    expect([stored.width, stored.height]).toEqual([outW, outH]);
  });

  it('does not enlarge a photo that is already small enough', async () => {
    const result = await normalisePhoto(await picture(640, 480));
    expect([result.width, result.height]).toEqual([640, 480]);
  });

  it('turns the picture upright before the orientation tag is dropped', async () => {
    const sideways = await sharp(await picture(60, 40))
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const result = await normalisePhoto(sideways);
    expect([result.width, result.height]).toEqual([40, 60]);
  });

  it('gives the same hash for the same picture and another for a different one', async () => {
    const [first, again, other] = await Promise.all([
      normalisePhoto(await picture(100, 100, 90)),
      normalisePhoto(await picture(100, 100, 90)),
      normalisePhoto(await picture(100, 100, 200)),
    ]);
    expect(first.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(again.sha256).toBe(first.sha256);
    expect(other.sha256).not.toBe(first.sha256);
  });

  it.each([
    ['an ordinary photo', 640, 480, 128, false, false],
    ['a photo taken with the lens covered', 640, 480, 4, true, false],
    ['a thumbnail', 120, 90, 128, false, true],
  ])('flags %s', async (_case, w, h, grey, veryDark, verySmall) => {
    const result = await normalisePhoto(await picture(w, h, grey));
    expect({ veryDark: result.veryDark, verySmall: result.verySmall }).toEqual({
      veryDark,
      verySmall,
    });
  });

  it.each([
    ['text', Buffer.from('<html>not a photo</html>')],
    ['nothing', Buffer.alloc(0)],
    ['the start of a JPEG and then noise', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5])],
  ])('refuses %s as not an image', async (_case, bytes) => {
    expect(await reasonOf(normalisePhoto(bytes))).toBe('not_an_image');
  });

  it('refuses an image type the platform does not accept', async () => {
    expect(await reasonOf(normalisePhoto(await picture(20, 20, 128, 'gif')))).toBe('not_an_image');
  });
});
