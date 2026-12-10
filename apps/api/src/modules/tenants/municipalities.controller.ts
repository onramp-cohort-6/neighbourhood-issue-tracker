import { Controller, Get, Inject } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { MunicipalitySummary } from '@nit/shared';
import { TenantsService } from './tenants.service.js';

@ApiTags('municipalities')
@Controller('municipalities')
export class MunicipalitiesController {
  constructor(@Inject(TenantsService) private readonly tenants: TenantsService) {}

  @Get()
  @ApiOperation({ summary: 'Municipalities live on the platform (public)' })
  async list(): Promise<{ items: MunicipalitySummary[] }> {
    return { items: await this.tenants.listActive() };
  }
}
