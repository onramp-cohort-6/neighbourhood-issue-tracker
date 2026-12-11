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
import { isValidDeviceId } from './device-id.js';

export interface DeviceRequest extends Request {
  deviceId?: string;
}

/**
 * Enforces the `access` each route declares in its `ApiDoc`, so what Swagger shows is
 * what the API does. Registered globally; a route with no declared access is refused.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(ENV) private readonly env: Env,
  ) {}

  canActivate(context: ExecutionContext): boolean {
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

    // Staff sign-in arrives with backend/auth-staff. Until then staff routes stay closed.
    throw new AppError('UNAUTHENTICATED', 'Staff sign-in is not available yet');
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
