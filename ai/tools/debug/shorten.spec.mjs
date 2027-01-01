import { describe, expect, it } from 'vitest';
import { shorten } from './shorten.mjs';

/** What the console keeps of a recorded body. Photo bytes and vectors must not stay in it. */

describe('a recorded body, made readable', () => {
  it('names a photo sent as base64 by its kind and size, without its bytes', () => {
    const bytes = 'A'.repeat(4096);
    const kept = shorten({ image_url: { url: `data:image/jpeg;base64,${bytes}` } });

    expect(kept).toEqual({ image_url: { url: '[image/jpeg, 3 KB, sent as base64]' } });
    expect(JSON.stringify(kept)).not.toContain('AAAA');
  });

  it('names a vector by its length and its first numbers', () => {
    const vector = Array.from({ length: 1024 }, (_, index) => index / 1000);

    expect(shorten({ embedding: { vector } })).toEqual({
      embedding: { vector: '[1024 numbers: 0, 0.001, 0.002, 0.003, …]' },
    });
  });

  it('keeps a short list of numbers, and a long list of anything else', () => {
    const location = [33.97, 35.63];
    const titles = Array.from({ length: 20 }, (_, index) => `Pothole ${index}`);

    expect(shorten({ location, titles })).toEqual({ location, titles });
    expect(shorten(Array.from({ length: 16 }, () => 1))).toHaveLength(16);
  });

  it('cuts a very long text and says how much is missing', () => {
    const kept = shorten('x'.repeat(20_050));

    expect(kept).toHaveLength(20_000 + '… [50 more characters]'.length);
    expect(kept.endsWith('… [50 more characters]')).toBe(true);
    expect(shorten('x'.repeat(20_000))).toHaveLength(20_000);
  });

  it('looks inside lists and objects, and leaves everything else as it is', () => {
    const body = {
      messages: [{ content: [{ type: 'text', text: 'A pothole' }, 'data:image/png;base64,AAAA'] }],
      confidence: 0.9,
      valid: true,
      description: null,
    };

    expect(shorten(body)).toEqual({
      messages: [
        { content: [{ type: 'text', text: 'A pothole' }, '[image/png, 0 KB, sent as base64]'] },
      ],
      confidence: 0.9,
      valid: true,
      description: null,
    });
  });
});
