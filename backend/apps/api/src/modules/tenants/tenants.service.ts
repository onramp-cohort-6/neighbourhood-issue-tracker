import { Inject, Injectable } from '@nestjs/common';
import type { MunicipalityListItem } from '@nit/shared';
import { BrandingService } from '../branding/branding.service.js';
import { TenantsRepository } from './tenants.repository.js';

@Injectable()
export class TenantsService {
  constructor(
    @Inject(TenantsRepository) private readonly tenants: TenantsRepository,
    @Inject(BrandingService) private readonly branding: BrandingService,
  ) {}

  async listActive(): Promise<MunicipalityListItem[]> {
    const rows = await this.tenants.listActive();
    return rows.map((row) => ({ ...row, branding: this.branding.present(row.branding) }));
  }
}
