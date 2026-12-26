import { Module } from '@nestjs/common';
import { TeamModule } from '../team/team.module.js';
import { AuditController } from './audit.controller.js';
import { AuditRepository } from './audit.repository.js';
import { AuditService } from './audit.service.js';

/** The municipality's audit log, for its managers. */
@Module({
  imports: [TeamModule],
  controllers: [AuditController],
  providers: [AuditService, AuditRepository],
})
export class AuditModule {}
