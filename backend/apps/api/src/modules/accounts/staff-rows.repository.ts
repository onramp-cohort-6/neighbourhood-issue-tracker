import { Injectable } from '@nestjs/common';
import { and, eq, municipalitySchema, sql, type MunicipalityDb, type StaffRow } from '@nit/db';

const { staff, fieldRole } = municipalitySchema;

type TenantRole = StaffRow['role'];

/** Staff rows in one municipality database. The database comes from the caller's scope. */
@Injectable()
export class StaffRowsRepository {
  async find(db: MunicipalityDb, accountId: string): Promise<StaffRow | null> {
    const [row] = await db.select().from(staff).where(eq(staff.accountId, accountId)).limit(1);
    return row ?? null;
  }

  async insert(
    db: MunicipalityDb,
    input: { accountId: string; displayName: string; role: TenantRole; fieldRoleId: string | null },
  ): Promise<void> {
    await db.insert(staff).values(input);
  }

  async update(
    db: MunicipalityDb,
    accountId: string,
    set: { displayName?: string; role?: TenantRole; fieldRoleId?: string | null; active?: boolean },
  ): Promise<void> {
    await db
      .update(staff)
      .set({ ...set, updatedAt: sql`now()` })
      .where(eq(staff.accountId, accountId));
  }

  async activeFieldRoleExists(db: MunicipalityDb, id: string): Promise<boolean> {
    const [row] = await db
      .select({ id: fieldRole.id })
      .from(fieldRole)
      .where(and(eq(fieldRole.id, id), eq(fieldRole.active, true)))
      .limit(1);
    return row !== undefined;
  }

  async activeManagers(db: MunicipalityDb): Promise<number> {
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(staff)
      .where(and(eq(staff.role, 'municipality_manager'), eq(staff.active, true)));
    return row?.count ?? 0;
  }
}
