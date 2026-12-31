import { Inject, Injectable, Logger } from '@nestjs/common';
import { listDigests } from '@nit/db';
import type { DigestList } from '@nit/shared';
import type { StaffPrincipal } from '../../common/auth/access-token.service.js';
import { TenantDb } from '../../common/tenancy/tenant-db.service.js';
import { TeamService } from '../team/team.service.js';

/** The weekly digests of the caller's own municipality. The worker writes them. */
@Injectable()
export class DigestsService {
  private readonly logger = new Logger(DigestsService.name);

  constructor(
    @Inject(TenantDb) private readonly tenants: TenantDb,
    @Inject(TeamService) private readonly team: TeamService,
  ) {}

  async latest(caller: StaffPrincipal, limit: number): Promise<DigestList> {
    const { db, staff } = await this.tenants.for(caller);
    await this.team.activeMember(db, staff);
    const items = await listDigests(db, limit, (weekStart) =>
      this.logger.warn(
        `The digest of ${weekStart} (${staff.municipalityId}) is not returned: its stored figures do not match the contract`,
      ),
    );
    return { items };
  }
}
