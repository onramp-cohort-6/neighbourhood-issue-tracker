import { describe, expect, it } from 'vitest';
import { parseEnv } from './env.js';

const required = {
  MAIN_DATABASE_URL: 'postgres://localhost/test',
  REDIS_URL: 'redis://localhost',
  DEVICE_ID_SECRET: 'x'.repeat(32),
  JWT_SECRET: 'x'.repeat(32),
  MEDIA_URL_SECRET: 'x'.repeat(32),
  S3_ACCESS_KEY_ID: 'test',
  S3_SECRET_ACCESS_KEY: 'test',
  S3_BUCKET: 'test',
};

describe('API_DOCS_ENABLED', () => {
  it.each([
    [undefined, true],
    ['', true],
    ['true', true],
    ['false', false],
  ])('%s gives %s', (value, expected) => {
    expect(parseEnv({ ...required, API_DOCS_ENABLED: value }).API_DOCS_ENABLED).toBe(expected);
  });

  it('refuses anything else, so a typo cannot leave the docs public unnoticed', () => {
    expect(() => parseEnv({ ...required, API_DOCS_ENABLED: 'no' })).toThrow(/API_DOCS_ENABLED/);
  });
});

describe('email settings', () => {
  it('are optional, and checked together when given', () => {
    expect(parseEnv(required)).toMatchObject({ SMTP_PORT: 587, SMTP_SECURE: false });
    expect(parseEnv(required).SMTP_HOST).toBeUndefined();
    expect(
      parseEnv({ ...required, SMTP_HOST: 'localhost', SMTP_PORT: '1025', MAIL_FROM: 'a@b.test' }),
    ).toMatchObject({ SMTP_HOST: 'localhost', SMTP_PORT: 1025, MAIL_FROM: 'a@b.test' });
    expect(() => parseEnv({ ...required, SMTP_HOST: 'localhost' })).toThrow(/MAIL_FROM/);
  });
});
