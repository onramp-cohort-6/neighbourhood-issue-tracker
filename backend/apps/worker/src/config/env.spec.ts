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

describe('how long reports and photos are kept', () => {
  it('keeps reports and photos for ever unless told otherwise', () => {
    const unset = { REPORT_RETENTION_DAYS: 0, PHOTO_RETENTION_DAYS: 0 };
    expect(parseEnv(REQUIRED)).toMatchObject(unset);
    expect(
      parseEnv({ ...REQUIRED, REPORT_RETENTION_DAYS: '', PHOTO_RETENTION_DAYS: '' }),
    ).toMatchObject(unset);
  });

  it('takes the retention in days', () => {
    const days = (reports: string, photos: string) =>
      parseEnv({ ...REQUIRED, REPORT_RETENTION_DAYS: reports, PHOTO_RETENTION_DAYS: photos });
    expect(days('30', '0')).toMatchObject({ REPORT_RETENTION_DAYS: 30, PHOTO_RETENTION_DAYS: 0 });
    expect(days('30', '90')).toMatchObject({ PHOTO_RETENTION_DAYS: 90 });
    // A resolved issue can be reopened for 7 days: what it needs is not deleted before.
    expect(() => days('6', '0')).toThrow(/REPORT_RETENTION_DAYS/);
    expect(() => days('-1', '0')).toThrow(/REPORT_RETENTION_DAYS/);
    expect(() => days('7.5', '0')).toThrow(/REPORT_RETENTION_DAYS/);
    // A photo stays while its report does, so these would not do what they say.
    expect(() => days('0', '90')).toThrow(/PHOTO_RETENTION_DAYS/);
    expect(() => days('90', '30')).toThrow(/PHOTO_RETENTION_DAYS/);
  });
});
