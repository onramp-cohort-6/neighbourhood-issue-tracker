import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { AppError } from '../errors/app-error.js';
import type { StaffPrincipal } from './access-token.service.js';

export interface StaffRequest extends Request {
  staff?: StaffPrincipal;
}

/** The signed-in staff member, on routes whose access lists staff roles. */
export const CurrentStaff = createParamDecorator(
  (_data: unknown, context: ExecutionContext): StaffPrincipal => {
    const staff = context.switchToHttp().getRequest<StaffRequest>().staff;
    if (!staff) throw new Error('CurrentStaff used on a route without staff access');
    return staff;
  },
);

/** A staff member tied to one municipality: everyone except master admins. */
export type TenantStaff = StaffPrincipal & { municipalityId: string };

/**
 * The municipality a staff member works for. The tenant always comes from the
 * verified token, never from the request, which is what keeps municipalities apart.
 */
export function tenantOf(staff: StaffPrincipal): TenantStaff {
  if (staff.municipalityId === null) {
    throw new AppError('FORBIDDEN', 'This action belongs to a municipality account');
  }
  return staff as TenantStaff;
}
