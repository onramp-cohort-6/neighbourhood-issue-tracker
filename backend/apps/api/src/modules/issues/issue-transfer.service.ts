import { Inject, Injectable } from '@nestjs/common';
import { TenantDbProvider, TenantNotFoundError, transferIssue, type MainDb } from '@nit/db';
import type { TransferBody, TransferResult } from '@nit/shared';
import type { StaffPrincipal } from '../../common/auth/access-token.service.js';
import { AppError, fieldError } from '../../common/errors/app-error.js';
import { TenantDb } from '../../common/tenancy/tenant-db.service.js';
import { MAIN_DB } from '../../infra/database/database.module.js';
import { JobQueue } from '../../infra/queue/job-queue.js';
import { TeamService } from '../team/team.service.js';

/**
 * Hands an issue to another municipality: the one case where a request reaches a
 * municipality database other than the caller's. It only ever writes there the issue the
 * caller's own municipality gives away, and reads nothing back.
 */
@Injectable()
export class IssueTransferService {
  constructor(
    @Inject(MAIN_DB) private readonly mainDb: MainDb,
    @Inject(TenantDb) private readonly tenants: TenantDb,
    @Inject(TenantDbProvider) private readonly provider: TenantDbProvider,
    @Inject(TeamService) private readonly team: TeamService,
    @Inject(JobQueue) private readonly jobs: JobQueue,
  ) {}

  async transfer(
    caller: StaffPrincipal,
    issueId: string,
    body: TransferBody,
  ): Promise<TransferResult> {
    const { db: sourceDb, staff } = await this.tenants.for(caller);
    await this.team.activeMember(sourceDb, staff);
    if (body.toMunicipalityId === staff.municipalityId) {
      throw fieldError('toMunicipalityId', 'INVALID_VALUE', 'The issue is already there');
    }
    const targetDb = await this.provider.forMunicipality(body.toMunicipalityId).catch((error) => {
      if (error instanceof TenantNotFoundError) {
        throw fieldError('toMunicipalityId', 'INVALID_VALUE', 'No such active municipality');
      }
      throw error;
    });

    const outcome = await transferIssue({
      mainDb: this.mainDb,
      sourceDb,
      targetDb,
      sourceMunicipalityId: staff.municipalityId,
      targetMunicipalityId: body.toMunicipalityId,
      issueId,
      version: body.version,
      actorId: staff.accountId,
      note: body.note,
    });
    switch (outcome.result) {
      case 'not_found':
        throw new AppError('NOT_FOUND', 'Issue not found');
      case 'version_conflict':
        throw new AppError('VERSION_CONFLICT', 'The issue was changed by someone else; reload it', {
          sentVersion: body.version,
          currentVersion: outcome.currentVersion,
        });
      case 'closed':
        throw new AppError('INVALID_TRANSITION', 'A closed issue cannot be transferred', {
          reason: 'ISSUE_CLOSED',
        });
      case 'transferred':
        await this.jobs.requestIndexSync(body.toMunicipalityId);
        await this.jobs.requestTranslation(body.toMunicipalityId, 'issue', issueId);
        return { issueId, refCode: outcome.refCode, municipalityId: body.toMunicipalityId };
    }
  }
}
