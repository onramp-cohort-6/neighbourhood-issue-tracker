import { Injectable } from '@nestjs/common';
import {
  afterCursor,
  and,
  desc,
  eq,
  municipalitySchema,
  type AuditLogRow,
  type MunicipalityDb,
} from '@nit/db';
import type { AuditLogQuery } from '@nit/shared';

const { auditLog, staff } = municipalitySchema;

export type AuditLogEntryRow = AuditLogRow & { actorName: string | null };

/** Reads one municipality's audit log. The database comes from the caller's scope. */
@Injectable()
export class AuditRepository {
  /** Newest first, one row more than `limit` so the caller knows if a page follows. */
  list(db: MunicipalityDb, query: AuditLogQuery): Promise<AuditLogEntryRow[]> {
    const [after] = query.cursor ?? [];
    return db
      .select({
        id: auditLog.id,
        action: auditLog.action,
        actorId: auditLog.actorId,
        targetType: auditLog.targetType,
        targetId: auditLog.targetId,
        data: auditLog.data,
        createdAt: auditLog.createdAt,
        actorName: staff.displayName,
      })
      .from(auditLog)
      .leftJoin(staff, eq(staff.accountId, auditLog.actorId))
      .where(
        and(
          query.targetType ? eq(auditLog.targetType, query.targetType) : undefined,
          query.action ? eq(auditLog.action, query.action) : undefined,
          query.targetId ? eq(auditLog.targetId, query.targetId) : undefined,
          query.actorId ? eq(auditLog.actorId, query.actorId) : undefined,
          typeof after === 'number' ? afterCursor([auditLog.id], [after], 'desc') : undefined,
        ),
      )
      .orderBy(desc(auditLog.id))
      .limit(query.limit + 1);
  }
}
