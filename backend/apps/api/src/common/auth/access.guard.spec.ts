import type { ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import type { Env } from '../../config/env.js';
import type { Access } from '../docs/api-doc.decorator.js';
import { AppError } from '../errors/app-error.js';
import { AccessGuard, type DeviceRequest } from './access.guard.js';
import { issueDeviceId } from './device-id.js';

const SECRET = 'test-secret-test-secret-test-secret!';

function setup(access: Access | undefined, headers: Record<string, string> = {}) {
  const reflector = { getAllAndOverride: () => access } as unknown as Reflector;
  const guard = new AccessGuard(reflector, { DEVICE_ID_SECRET: SECRET } as Env);
  const request = {
    header: (name: string) => headers[name.toLowerCase()],
  } as unknown as DeviceRequest;
  const context = {
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { guard, context, request };
}

function codeOf(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    return error instanceof AppError ? error.code : 'not an AppError';
  }
  return undefined;
}

describe('AccessGuard', () => {
  it('lets anyone through a public route', () => {
    const { guard, context } = setup('public');
    expect(guard.canActivate(context)).toBe(true);
  });

  it('refuses a route that declares no access', () => {
    const { guard, context } = setup(undefined);
    expect(codeOf(() => guard.canActivate(context))).toBe('FORBIDDEN');
  });

  it('accepts a valid device ID and hands it to the route', () => {
    const deviceId = issueDeviceId(SECRET);
    const { guard, context, request } = setup('device', { 'x-device-id': deviceId });

    expect(guard.canActivate(context)).toBe(true);
    expect(request.deviceId).toBe(deviceId);
  });

  it('rejects a missing or forged device ID with INVALID_DEVICE_ID', () => {
    const missing = setup('device');
    const forged = setup('device', {
      'x-device-id': issueDeviceId('some-other-secret-some-other-1'),
    });

    expect(codeOf(() => missing.guard.canActivate(missing.context))).toBe('INVALID_DEVICE_ID');
    expect(codeOf(() => forged.guard.canActivate(forged.context))).toBe('INVALID_DEVICE_ID');
  });

  it('keeps staff routes closed until staff sign-in exists', () => {
    const { guard, context } = setup(['municipality_manager']);
    expect(codeOf(() => guard.canActivate(context))).toBe('UNAUTHENTICATED');
  });
});
