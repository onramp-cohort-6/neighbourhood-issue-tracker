import { Inject, Injectable } from '@nestjs/common';
import { encodeCursor, type AuditEntry, type AuditLogPage, type AuditLogQuery } from '@nit/shared';
import type { StaffPrincipal } from '../../common/auth/access-token.service.js';
import { TenantDb } from '../../common/tenancy/tenant-db.service.js';
import { TeamService } from '../team/team.service.js';
import { AuditRepository, type AuditLogEntryRow } from './audit.repository.js';

function toEntry(row: AuditLogEntryRow): AuditEntry {
  return {
    id: row.id,
    action: row.action,
    actor: { id: row.actorId, displayName: row.actorName },
    target: { type: row.targetType, id: row.targetId },
    data: row.data,
    at: row.createdAt.toISOString(),
  };
}

/** The audit log of the caller's own municipality. Entries are written where changes are made. */
@Injectable()
export class AuditService {
  constructor(
    @Inject(AuditRepository) private readonly repo: AuditRepository,
    @Inject(TenantDb) private readonly tenants: TenantDb,
    @Inject(TeamService) private readonly team: TeamService,
  ) {}

  async list(caller: StaffPrincipal, query: AuditLogQuery): Promise<AuditLogPage> {
    const { db, staff } = await this.tenants.for(caller);
    await this.team.activeMember(db, staff);
    const rows = await this.repo.list(db, query);
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: page.map(toEntry),
      nextCursor: rows.length > query.limit && last ? encodeCursor([last.id]) : null,
    };
  }
}
