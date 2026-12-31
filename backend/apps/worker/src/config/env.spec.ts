import { describe, expect, it } from 'vitest';
import { parseEnv } from './env.js';

const REQUIRED = {
  MAIN_DATABASE_URL: 'postgres://user:pass@localhost:5432/main',
  REDIS_URL: 'redis://localhost:6379',
  MEDIA_URL_SECRET: 'a-media-secret-that-is-long-enough-123',
  S3_ACCESS_KEY_ID: 'key',
  S3_SECRET_ACCESS_KEY: 'secret',
  S3_BUCKET: 'photos',
};

describe('the confidence below which staff review an analysis', () => {
  // Measured on the tuning answers: the model never states under 0.8, so a lower
  // threshold catches nothing.
  it('is 0.9 unless set, an empty value included', () => {
    expect(parseEnv(REQUIRED).AI_REVIEW_BELOW_CONFIDENCE).toBe(0.9);
    expect(
      parseEnv({ ...REQUIRED, AI_REVIEW_BELOW_CONFIDENCE: '' }).AI_REVIEW_BELOW_CONFIDENCE,
    ).toBe(0.9);
  });

  it('can be set, and turned off with 0', () => {
    expect(
      parseEnv({ ...REQUIRED, AI_REVIEW_BELOW_CONFIDENCE: '0.7' }).AI_REVIEW_BELOW_CONFIDENCE,
    ).toBe(0.7);
    expect(
      parseEnv({ ...REQUIRED, AI_REVIEW_BELOW_CONFIDENCE: '0' }).AI_REVIEW_BELOW_CONFIDENCE,
    ).toBe(0);
  });
});
