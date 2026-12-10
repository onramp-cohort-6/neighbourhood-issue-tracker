import { Inject, Injectable } from '@nestjs/common';
import type { MunicipalitySummary } from '@nit/shared';
import { TenantsRepository } from './tenants.repository.js';

@Injectable()
export class TenantsService {
  constructor(@Inject(TenantsRepository) private readonly tenants: TenantsRepository) {}

  listActive(): Promise<MunicipalitySummary[]> {
    return this.tenants.listActive();
  }
}
