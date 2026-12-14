import {
  Inject,
  Injectable,
  createParamDecorator,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DEVICE_ID_HEADER } from '@nit/shared';
import type { Request } from 'express';
import { ENV, type Env } from '../../config/env.js';
import { ACCESS_KEY, type Access } from '../docs/api-doc.decorator.js';
import { AppError } from '../errors/app-error.js';
import { AccessTokenService } from './access-token.service.js';
import type { StaffRequest } from './current-staff.decorator.js';
import { isValidDeviceId } from './device-id.js';

export interface DeviceRequest extends Request {
  deviceId?: string;
}

/**
 * Enforces the `access` each route declares in its `ApiDoc`, so what Swagger shows is
 * what the API does. Registered globally; a route with no declared access is refused.
 *
 * - public: anyone
 * - device: a valid `X-Device-Id` (anonymous resident)
 * - staff roles: a valid bearer access token whose role is listed
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(ENV) private readonly env: Env,
    @Inject(AccessTokenService) private readonly tokens: AccessTokenService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const access = this.reflector.getAllAndOverride<Access | undefined>(ACCESS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (access === undefined) {
      throw new AppError('FORBIDDEN', 'This route declares no access rule');
    }
    if (access === 'public') return true;

    if (access === 'device') {
      const request = context.switchToHttp().getRequest<DeviceRequest>();
      const deviceId = request.header(DEVICE_ID_HEADER);
      if (!isValidDeviceId(deviceId, this.env.DEVICE_ID_SECRET)) {
        throw new AppError(
          'INVALID_DEVICE_ID',
          `Missing or unknown ${DEVICE_ID_HEADER} header; get one from POST /v1/devices`,
        );
      }
      request.deviceId = deviceId;
      return true;
    }

    const request = context.switchToHttp().getRequest<StaffRequest>();
    const header = request.header('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
    const staff = token ? await this.tokens.verify(token) : null;
    if (!staff) {
      throw new AppError('UNAUTHENTICATED', 'Missing, invalid or expired access token');
    }
    if (!access.includes(staff.role)) {
      throw new AppError('FORBIDDEN', `Role ${staff.role} may not call this route`);
    }
    request.staff = staff;
    return true;
  }
}

/** The checked device ID of the caller, on routes with `access: 'device'`. */
export const CurrentDevice = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => {
    const deviceId = context.switchToHttp().getRequest<DeviceRequest>().deviceId;
    if (!deviceId) throw new Error('CurrentDevice used on a route without device access');
    return deviceId;
  },
);
