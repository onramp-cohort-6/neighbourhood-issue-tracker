import { describe, expect, it } from 'vitest';
import { parseEnv } from './env.js';

const TOKEN = 'test-token-0123456789abcdef';

describe('parseEnv', () => {
  it('fills the defaults when only the token is given', () => {
    expect(parseEnv({ CIVIC_AI_TOKEN: TOKEN })).toEqual({
      NODE_ENV: 'development',
      AI_HOST: '0.0.0.0',
      AI_PORT: 8000,
      CIVIC_AI_TOKEN: TOKEN,
      AI_PROVIDER: 'stub',
      AI_STUB_CHECK_PHOTOS: false,
      PHOTO_ALLOWED_ORIGINS: ['http://localhost:3000'],
      PHOTO_MAX_BYTES: 8 * 1024 * 1024,
      PHOTO_FETCH_TIMEOUT_MS: 5000,
      PHOTO_REUSE_SECONDS: 300,
      PHOTO_REUSE_MAX_BYTES: 32 * 1024 * 1024,
      EMBEDDING_DIMENSIONS: 1024,
      AI_DAILY_BUDGET_USD: 2,
      AI_REQUEST_DEADLINE_MS: 17_000,
      AI_MAX_OUTPUT_TOKENS: 2000,
      AI_CACHE_TTL_SECONDS: 3600,
      AI_MAX_CONCURRENT_REQUESTS: 8,
      FEATURE_SUMMARIZE_DIGEST: false,
      FEATURE_MATCH_DUPLICATE: false,
      FEATURE_VERIFY_RESOLUTION: false,
      FEATURE_SUGGEST_CATEGORY: false,
      LOG_LEVEL: 'info',
    });
  });

  it('takes an embedding model in the vendor/model form, and none by default', () => {
    const model = (value?: string) =>
      parseEnv({ CIVIC_AI_TOKEN: TOKEN, OPENROUTER_EMBEDDING_MODEL: value })
        .OPENROUTER_EMBEDDING_MODEL;
    expect(model()).toBeUndefined();
    expect(model('baai/bge-m3')).toBe('baai/bge-m3');
    expect(() => model('bge-m3')).toThrow(/OPENROUTER_EMBEDDING_MODEL/);
  });

  it('switches an endpoint beyond contract v1 on only for the word "true"', () => {
    const digest = (value?: string) =>
      parseEnv({ CIVIC_AI_TOKEN: TOKEN, FEATURE_SUMMARIZE_DIGEST: value }).FEATURE_SUMMARIZE_DIGEST;
    expect(digest('true')).toBe(true);
    expect(digest('false')).toBe(false);
    expect(digest()).toBe(false);
    // "1", "yes" or "TRUE" would be a guess at what was meant: the service does not start.
    for (const unclear of ['1', 'yes', 'TRUE']) {
      expect(() => digest(unclear)).toThrow(/FEATURE_SUMMARIZE_DIGEST/);
    }
  });

  it('has a switch of its own for each endpoint beyond contract v1', () => {
    const switches = [
      'FEATURE_SUMMARIZE_DIGEST',
      'FEATURE_MATCH_DUPLICATE',
      'FEATURE_VERIFY_RESOLUTION',
      'FEATURE_SUGGEST_CATEGORY',
    ] as const;
    for (const on of switches) {
      const env = parseEnv({ CIVIC_AI_TOKEN: TOKEN, [on]: 'true' });
      expect(switches.filter((name) => env[name])).toEqual([on]);
    }
  });

  it('has no similarity floor unless one is set, and takes one between -1 and 1', () => {
    const floor = (value?: string) =>
      parseEnv({ CIVIC_AI_TOKEN: TOKEN, DUPLICATE_SIMILARITY_FLOOR: value })
        .DUPLICATE_SIMILARITY_FLOOR;
    expect(floor()).toBeUndefined();
    // An empty line in the .env file means "not set", not 0.
    expect(floor('')).toBeUndefined();
    expect(floor('0.55')).toBe(0.55);
    expect(() => floor('1.2')).toThrow(/DUPLICATE_SIMILARITY_FLOOR/);
    expect(() => floor('high')).toThrow(/DUPLICATE_SIMILARITY_FLOOR/);
  });

  it('reduces the allowed photo addresses to their origins', () => {
    const env = parseEnv({
      CIVIC_AI_TOKEN: TOKEN,
      PHOTO_ALLOWED_ORIGINS: 'https://api.example.org/v1/media/, http://localhost:3000',
    });
    expect(env.PHOTO_ALLOWED_ORIGINS).toEqual(['https://api.example.org', 'http://localhost:3000']);
  });

  it.each([['api.example.org'], ['file:///etc'], ['https://ok.example, nonsense']])(
    'refuses the photo address list %s and names the variable',
    (list) => {
      expect(() => parseEnv({ CIVIC_AI_TOKEN: TOKEN, PHOTO_ALLOWED_ORIGINS: list })).toThrow(
        /PHOTO_ALLOWED_ORIGINS/,
      );
    },
  );

  it('refuses to start on the model without a key and a model name, and names both', () => {
    const attempt = () => parseEnv({ CIVIC_AI_TOKEN: TOKEN, AI_PROVIDER: 'openrouter' });
    expect(attempt).toThrow(/OPENROUTER_API_KEY/);
    expect(attempt).toThrow(/OPENROUTER_MODEL/);
  });

  it('starts on the model once both are set', () => {
    const env = parseEnv({
      CIVIC_AI_TOKEN: TOKEN,
      AI_PROVIDER: 'openrouter',
      OPENROUTER_API_KEY: 'sk-or-0123456789abcdef0123',
      OPENROUTER_MODEL: 'vendor/model-x',
    });
    expect(env.AI_PROVIDER).toBe('openrouter');
  });

  it('refuses a provider that does not exist and names the variable', () => {
    expect(() => parseEnv({ CIVIC_AI_TOKEN: TOKEN, AI_PROVIDER: 'magic' })).toThrow(/AI_PROVIDER/);
  });

  it('reads the port as a number and ignores variables it does not know', () => {
    const env = parseEnv({ CIVIC_AI_TOKEN: TOKEN, AI_PORT: '9100', PATH: '/usr/bin' });
    expect(env.AI_PORT).toBe(9100);
    expect(env).not.toHaveProperty('PATH');
  });

  it('treats an empty value as not set, as an empty line in .env would be', () => {
    expect(parseEnv({ CIVIC_AI_TOKEN: TOKEN, AI_PORT: '', LOG_LEVEL: '' })).toMatchObject({
      AI_PORT: 8000,
      LOG_LEVEL: 'info',
    });
  });

  it('refuses to start without the token and names the variable', () => {
    expect(() => parseEnv({})).toThrow(/CIVIC_AI_TOKEN/);
    expect(() => parseEnv({ CIVIC_AI_TOKEN: '' })).toThrow(/CIVIC_AI_TOKEN/);
  });

  it('refuses a token that is too short, without repeating it in the message', () => {
    const attempt = () => parseEnv({ CIVIC_AI_TOKEN: 'short-secret' });
    expect(attempt).toThrow(/CIVIC_AI_TOKEN/);
    expect(attempt).not.toThrow(/short-secret/);
  });

  it.each([['abc'], ['0'], ['70000'], ['80.5']])(
    'refuses the malformed port %s and names the variable',
    (port) => {
      expect(() => parseEnv({ CIVIC_AI_TOKEN: TOKEN, AI_PORT: port })).toThrow(/AI_PORT/);
    },
  );

  it.each([
    ['a model that is not vendor/model', { OPENROUTER_MODEL: 'just-a-name' }, /OPENROUTER_MODEL/],
    [
      'a deadline past the worker’s own',
      { AI_REQUEST_DEADLINE_MS: '25000' },
      /AI_REQUEST_DEADLINE_MS/,
    ],
    ['a negative budget', { AI_DAILY_BUDGET_USD: '-1' }, /AI_DAILY_BUDGET_USD/],
    [
      'no request allowed at all',
      { AI_MAX_CONCURRENT_REQUESTS: '0' },
      /AI_MAX_CONCURRENT_REQUESTS/,
    ],
    [
      'an output limit too low to hold an answer',
      { AI_MAX_OUTPUT_TOKENS: '50' },
      /AI_MAX_OUTPUT_TOKENS/,
    ],
  ])('refuses %s and names the variable', (_case, change, message) => {
    expect(() => parseEnv({ CIVIC_AI_TOKEN: TOKEN, ...change })).toThrow(message);
  });

  it('refuses a key that is too short, without repeating it', () => {
    const attempt = () => parseEnv({ CIVIC_AI_TOKEN: TOKEN, OPENROUTER_API_KEY: 'sk-short' });
    expect(attempt).toThrow(/OPENROUTER_API_KEY/);
    expect(attempt).not.toThrow(/sk-short/);
  });

  it('names every bad variable at once', () => {
    const attempt = () => parseEnv({ AI_PORT: 'abc', LOG_LEVEL: 'loud' });
    expect(attempt).toThrow(/CIVIC_AI_TOKEN/);
    expect(attempt).toThrow(/AI_PORT/);
    expect(attempt).toThrow(/LOG_LEVEL/);
  });
});
