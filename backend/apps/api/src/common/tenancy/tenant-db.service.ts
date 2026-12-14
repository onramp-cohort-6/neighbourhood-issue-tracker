import { Inject, Injectable } from '@nestjs/common';
import { TenantDbProvider, type MunicipalityDb } from '@nit/db';
import type { StaffPrincipal } from '../auth/access-token.service.js';
import { tenantOf, type TenantStaff } from '../auth/current-staff.decorator.js';

/**
 * The one way services reach a municipality database for a staff request: from the
 * verified token's municipality, never from anything the client sent.
 */
@Injectable()
export class TenantDb {
  constructor(@Inject(TenantDbProvider) private readonly provider: TenantDbProvider) {}

  async for(staff: StaffPrincipal): Promise<{ db: MunicipalityDb; staff: TenantStaff }> {
    const scoped = tenantOf(staff);
    // Staff can prepare their team while the municipality is being onboarded; a
    // suspended municipality locks them out.
    const db = await this.provider.forMunicipality(scoped.municipalityId, ['active', 'onboarding']);
    return { db, staff: scoped };
  }
}
