import { Module } from '@nestjs/common';
import { TeamModule } from '../team/team.module.js';
import { IssueTransferService } from './issue-transfer.service.js';
import { IssuesController } from './issues.controller.js';
import { IssuesRepository } from './issues.repository.js';
import { IssuesService } from './issues.service.js';

/** Staff work on a municipality's issues. */
@Module({
  imports: [TeamModule],
  controllers: [IssuesController],
  providers: [IssuesService, IssuesRepository, IssueTransferService],
})
export class IssuesModule {}
