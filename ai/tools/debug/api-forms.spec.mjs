import { describe, expect, it } from 'vitest';
import {
  Refused,
  addressOf,
  describeApi,
  hideSecrets,
  keptCredentialRefused,
} from './api-forms.mjs';

/** The part of the debug console that asks nobody anything: tried here without a service. */

describe('what the console shows of a call', () => {
  it('hides every token, password and device ID, at any depth', () => {
    const shown = hideSecrets({
      accessToken: 'a',
      refreshToken: 'b',
      password: 'c',
      deviceId: 'd',
      staff: { email: 'manager@demo.test', setupToken: 'e' },
      items: [{ token: 'f', title: 'A pothole' }],
    });

    expect(shown).toEqual({
      accessToken: '(hidden)',
      refreshToken: '(hidden)',
      password: '(hidden)',
      deviceId: '(hidden)',
      staff: { email: 'manager@demo.test', setupToken: '(hidden)' },
      items: [{ token: '(hidden)', title: 'A pothole' }],
    });
  });

  it('leaves alone what is not a secret, and a secret that is not there', () => {
    expect(hideSecrets({ tokens: 3, refreshToken: null, note: 'password' })).toEqual({
      tokens: 3,
      refreshToken: null,
      note: 'password',
    });
    expect(hideSecrets('text')).toBe('text');
    expect(hideSecrets(null)).toBeNull();
  });
});

describe('the address of one call', () => {
  const issue = { path: '/v1/issues/{issueId}' };

  it('puts the values into the path and the query, without the /v1 in front', () => {
    expect(addressOf(issue, { issueId: 'iss_1' }, { status: 'reported,resolved', limit: 5 })).toBe(
      '/issues/iss_1?status=reported%2Cresolved&limit=5',
    );
    expect(addressOf(issue, { issueId: 'iss_1' }, { cursor: '' })).toBe('/issues/iss_1');
  });

  it('keeps a value inside its part of the path', () => {
    expect(addressOf(issue, { issueId: 'a?b#c@d' })).toBe('/issues/a%3Fb%23c%40d');
    expect(addressOf({ path: '/v1/media/{path}' }, { path: 'mun_demo/photo 1.jpg' })).toBe(
      '/media/mun_demo/photo%201.jpg',
    );
    for (const climbing of ['..', '../staff', 'a/../b', './a']) {
      expect(() => addressOf(issue, { issueId: climbing })).toThrow(Refused);
    }
  });

  it('refuses a path with a value missing, and inputs that are not what they should be', () => {
    expect(() => addressOf(issue, {})).toThrow(/needs a value for "issueId"/);
    expect(() => addressOf(issue, { issueId: ' ' })).toThrow(Refused);
    expect(() => addressOf(issue, ['iss_1'])).toThrow(Refused);
    expect(() => addressOf(issue, { issueId: 'iss_1' }, { status: ['reported'] })).toThrow(Refused);
  });
});

describe('who an endpoint is called as', () => {
  const device = { name: 'X-Device-Id', in: 'header', required: true, schema: { type: 'string' } };
  const access = (who) => ({
    security: [{ bearer: [] }],
    description: `Does it.\n\n**Access:** ${who}`,
  });
  const { operations } = describeApi({
    paths: {
      '/v1/municipalities': { get: { tags: ['public'] } },
      '/v1/reports/mine': { get: { parameters: [device] } },
      '/v1/staff/members': { post: access('Municipality manager') },
      '/v1/staff/issues/{issueId}/status': { post: access('Field officer, Municipality manager') },
      '/v1/staff/issues': { get: access('Viewer and above') },
      '/v1/admin/overview': { get: access('Platform administrator') },
    },
  });
  const callAs = (path) => operations.find((operation) => operation.path === path).callAs;

  it('is read from what the API says about the endpoint', () => {
    expect(callAs('/v1/municipalities')).toBe('nobody');
    expect(callAs('/v1/reports/mine')).toBe('resident');
    expect(callAs('/v1/staff/members')).toBe('manager');
    expect(callAs('/v1/staff/issues/{issueId}/status')).toBe('manager');
    expect(callAs('/v1/staff/issues')).toBe('viewer');
    expect(callAs('/v1/admin/overview')).toBe('admin');
  });
});

describe('asking again with a new sign-in or device', () => {
  const refusal = (code, status = 401) => ({ status, body: { error: { code } } });

  it('happens when the API refused what the console kept for this caller', () => {
    expect(keptCredentialRefused('resident', refusal('INVALID_DEVICE_ID'))).toBe(true);
    expect(keptCredentialRefused('manager', refusal('UNAUTHENTICATED'))).toBe(true);
  });

  it('does not happen when a new one would change nothing', () => {
    // A resident on a staff route: the device the console kept is still good.
    expect(keptCredentialRefused('resident', refusal('UNAUTHENTICATED'))).toBe(false);
    // A staff member on a resident's route, and a sign-in with a wrong password.
    expect(keptCredentialRefused('manager', refusal('INVALID_DEVICE_ID'))).toBe(false);
    expect(keptCredentialRefused('manager', refusal('INVALID_CREDENTIALS'))).toBe(false);
    expect(keptCredentialRefused('nobody', refusal('UNAUTHENTICATED'))).toBe(false);
    expect(keptCredentialRefused('manager', refusal('FORBIDDEN', 403))).toBe(false);
    expect(keptCredentialRefused('resident', { status: 401, body: 'not JSON' })).toBe(false);
  });
});
