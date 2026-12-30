import { Module } from '@nestjs/common';
import { BrandingModule } from '../branding/branding.module.js';
import { MunicipalitiesController } from './municipalities.controller.js';
import { TenantsRepository } from './tenants.repository.js';
import { TenantsService } from './tenants.service.js';

/** The municipality registry. Onboarding and db_ref management are added here. */
@Module({
  imports: [BrandingModule],
  controllers: [MunicipalitiesController],
  providers: [TenantsService, TenantsRepository],
  exports: [TenantsService],
})
export class TenantsModule {}
