import { Injectable } from '@nestjs/common';
import {
  and,
  eq,
  municipalitySchema,
  recordAudit,
  sql,
  type MunicipalityDb,
  type StaffRow,
} from '@nit/db';

const { staff, fieldRole } = municipalitySchema;

type TenantRole = StaffRow['role'];

/**
 * Staff rows in one municipality database. The database comes from the caller's scope.
 * Every write records its audit log entry in the same transaction.
 */
@Injectable()
export class StaffRowsRepository {
  async find(db: MunicipalityDb, accountId: string): Promise<StaffRow | null> {
    const [row] = await db.select().from(staff).where(eq(staff.accountId, accountId)).limit(1);
    return row ?? null;
  }

  async insert(
    db: MunicipalityDb,
    input: { accountId: string; displayName: string; role: TenantRole; fieldRoleId: string | null },
    actorId: string,
  ): Promise<void> {
    await db.transaction(async (tx) => {
      await tx.insert(staff).values(input);
      await recordAudit(tx, [
        {
          action: 'staff.invited',
          actorId,
          targetId: input.accountId,
          data: { role: input.role, fieldRoleId: input.fieldRoleId },
        },
      ]);
    });
  }

  async activeFieldRoleExists(db: MunicipalityDb, id: string): Promise<boolean> {
    const [row] = await db
      .select({ id: fieldRole.id })
      .from(fieldRole)
      .where(and(eq(fieldRole.id, id), eq(fieldRole.active, true)))
      .limit(1);
    return row !== undefined;
  }

  /**
   * Updates a staff row, unless that would leave the municipality without an active
   * manager. The managers are locked while counting, so two managers demoting each
   * other at the same moment cannot both succeed: the second one waits, then sees one.
   */
  async updateKeepingAManager(
    db: MunicipalityDb,
    accountId: string,
    set: { displayName?: string; role?: TenantRole; fieldRoleId?: string | null; active?: boolean },
    losesManager: boolean,
    audit: { actorId: string; changed: readonly string[] },
  ): Promise<'updated' | 'last_manager'> {
    return db.transaction(async (tx) => {
      if (losesManager) {
        const managers = await tx
          .select({ id: staff.accountId })
          .from(staff)
          .where(and(eq(staff.role, 'municipality_manager'), eq(staff.active, true)))
          .for('update');
        if (managers.length <= 1) return 'last_manager';
      }
      await tx
        .update(staff)
        .set({ ...set, updatedAt: sql`now()` })
        .where(eq(staff.accountId, accountId));
      if (audit.changed.length > 0) {
        await recordAudit(tx, [
          {
            action: 'staff.updated',
            actorId: audit.actorId,
            targetId: accountId,
            data: { changed: audit.changed, role: set.role, active: set.active },
          },
        ]);
      }
      return 'updated';
    });
  }
}
