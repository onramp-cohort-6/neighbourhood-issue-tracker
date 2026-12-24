import type { ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import type { Env } from '../../config/env.js';
import type { Access } from '../docs/api-doc.decorator.js';
import { AppError } from '../errors/app-error.js';
import { AccessTokenService, type StaffPrincipal } from './access-token.service.js';
import { AccessGuard, type DeviceRequest } from './access.guard.js';
import type { StaffRequest } from './current-staff.decorator.js';
import { issueDeviceId } from './device-id.js';

const env = {
  DEVICE_ID_SECRET: 'test-secret-test-secret-test-secret!',
  JWT_SECRET: 'jwt-test-secret-jwt-test-secret-jwt!',
} as Env;
const tokens = new AccessTokenService(env);

const OFFICER: StaffPrincipal = {
  accountId: 'acc_01jf3k8q2m7x9v4t6r1p0s5n8b',
  role: 'field_officer',
  municipalityId: 'mun_demo',
  sessionId: 'ses_01jf3k8q2m7x9v4t6r1p0s5n8b',
};

function setup(
  access: Access | undefined,
  headers: Record<string, string> = {},
  extra: Partial<Env> = {},
) {
  const reflector = { getAllAndOverride: () => access } as unknown as Reflector;
  const guard = new AccessGuard(reflector, { ...env, ...extra }, tokens);
  const request = {
    header: (name: string) => headers[name.toLowerCase()],
  } as unknown as DeviceRequest & StaffRequest;
  const context = {
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { guard, context, request };
}

async function codeOf(run: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await run();
  } catch (error) {
    return error instanceof AppError ? error.code : 'not an AppError';
  }
  return undefined;
}

describe('AccessGuard', () => {
  it('lets anyone through a public route', async () => {
    const { guard, context } = setup('public');
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('refuses a route that declares no access', async () => {
    const { guard, context } = setup(undefined);
    expect(await codeOf(() => guard.canActivate(context))).toBe('FORBIDDEN');
  });

  it('opens a monitoring route to the metrics token only, and hides it when none is set', async () => {
    const METRICS_TOKEN = 'metrics-token-of-the-server';
    const run = (authorization: string, extra: Partial<Env>) => {
      const { guard, context } = setup('operations', { authorization }, extra);
      return codeOf(() => guard.canActivate(context));
    };
    const { token: staff } = await tokens.issue(OFFICER);

    expect(await run(`Bearer ${METRICS_TOKEN}`, { METRICS_TOKEN })).toBeUndefined();
    expect(await run('Bearer wrong', { METRICS_TOKEN })).toBe('UNAUTHENTICATED');
    expect(await run('', { METRICS_TOKEN })).toBe('UNAUTHENTICATED');
    expect(await run(`Bearer ${staff}`, { METRICS_TOKEN })).toBe('UNAUTHENTICATED');
    expect(await run('', {})).toBe('NOT_FOUND');
  });

  it('accepts a valid device ID and hands it to the route', async () => {
    const deviceId = issueDeviceId(env.DEVICE_ID_SECRET);
    const { guard, context, request } = setup('device', { 'x-device-id': deviceId });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.deviceId).toBe(deviceId);
  });

  it('rejects a missing or forged device ID with INVALID_DEVICE_ID', async () => {
    const missing = setup('device');
    const forged = setup('device', {
      'x-device-id': issueDeviceId('some-other-secret-some-other-1'),
    });

    expect(await codeOf(() => missing.guard.canActivate(missing.context))).toBe(
      'INVALID_DEVICE_ID',
    );
    expect(await codeOf(() => forged.guard.canActivate(forged.context))).toBe('INVALID_DEVICE_ID');
  });

  it('accepts a staff token with an allowed role and hands the caller to the route', async () => {
    const { token } = await tokens.issue(OFFICER);
    const { guard, context, request } = setup(['field_officer', 'municipality_manager'], {
      authorization: `Bearer ${token}`,
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.staff).toEqual(OFFICER);
  });

  it('answers FORBIDDEN to a valid token with a role that is not allowed', async () => {
    const { token } = await tokens.issue(OFFICER);
    const { guard, context } = setup(['municipality_manager'], {
      authorization: `Bearer ${token}`,
    });

    expect(await codeOf(() => guard.canActivate(context))).toBe('FORBIDDEN');
  });

  it('answers UNAUTHENTICATED to a missing, forged or expired token', async () => {
    const other = new AccessTokenService({ ...env, JWT_SECRET: 'x'.repeat(40) } as Env);
    const forged = (await other.issue(OFFICER)).token;
    const expired = (await tokens.issue(OFFICER, new Date(Date.now() - 3600_000))).token;

    for (const headers of <Record<string, string>[]>[
      {},
      { authorization: 'Bearer not-a-token' },
      { authorization: `Bearer ${forged}` },
      { authorization: `Bearer ${expired}` },
      { authorization: `Basic ${forged}` },
    ]) {
      const { guard, context } = setup(['field_officer'], headers);
      expect(await codeOf(() => guard.canActivate(context))).toBe('UNAUTHENTICATED');
    }
  });

  it('does not let a device ID stand in for a staff token', async () => {
    const { guard, context } = setup(['field_officer'], {
      'x-device-id': issueDeviceId(env.DEVICE_ID_SECRET),
    });

    expect(await codeOf(() => guard.canActivate(context))).toBe('UNAUTHENTICATED');
  });
});
