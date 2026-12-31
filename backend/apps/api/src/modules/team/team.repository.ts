import { Inject, Injectable } from '@nestjs/common';
import {
  asc,
  eq,
  inArray,
  mainSchema,
  municipalitySchema,
  recordAudit,
  sql,
  localizedSet,
  translatedFrom,
  type FieldRoleRow,
  type MainDb,
  type MunicipalityDb,
  type StaffRow,
} from '@nit/db';
import { applyHumanEdit, type IssueCategory, type LocalizedText } from '@nit/shared';
import { MAIN_DB } from '../../infra/database/database.module.js';

const { fieldRole, staff } = municipalitySchema;
const { account } = mainSchema;

export type FieldRoleWithCount = FieldRoleRow & { memberCount: number };

/** Field roles and staff of one municipality, plus their accounts in the main DB. */
@Injectable()
export class TeamRepository {
  constructor(@Inject(MAIN_DB) private readonly mainDb: MainDb) {}

  async member(db: MunicipalityDb, accountId: string): Promise<StaffRow | null> {
    const [row] = await db.select().from(staff).where(eq(staff.accountId, accountId)).limit(1);
    return row ?? null;
  }

  async listRoles(db: MunicipalityDb): Promise<FieldRoleWithCount[]> {
    return db
      .select({
        ...this.roleColumns(),
        memberCount: sql<number>`(select count(*)::int from staff s where s.field_role_id = field_role.id and s.active)`,
      })
      .from(fieldRole)
      .orderBy(asc(fieldRole.id));
  }

  async role(db: MunicipalityDb, id: string): Promise<FieldRoleWithCount | null> {
    const [row] = await db
      .select({
        ...this.roleColumns(),
        memberCount: sql<number>`(select count(*)::int from staff s where s.field_role_id = field_role.id and s.active)`,
      })
      .from(fieldRole)
      .where(eq(fieldRole.id, id))
      .limit(1);
    return row ?? null;
  }

  async insertRole(
    db: MunicipalityDb,
    input: {
      id: string;
      name: LocalizedText;
      description: LocalizedText;
      categories: IssueCategory[];
    },
    actorId: string,
  ): Promise<void> {
    await db.transaction(async (tx) => {
      await tx.insert(fieldRole).values({
        id: input.id,
        ...localizedSet('name', input.name),
        ...localizedSet('description', input.description),
        categories: input.categories,
      } as typeof fieldRole.$inferInsert);
      await recordAudit(tx, [
        {
          action: 'field_role.created',
          actorId,
          targetId: input.id,
          data: { categories: input.categories },
        },
      ]);
    });
  }

  async updateRole(
    db: MunicipalityDb,
    id: string,
    input: {
      name?: LocalizedText;
      description?: LocalizedText;
      categories?: IssueCategory[];
      active?: boolean;
    },
    actorId: string,
  ): Promise<boolean> {
    return db.transaction(async (tx) => {
      // Locked, so the languages kept are the ones the row has when it is written.
      const [current] = await tx.select().from(fieldRole).where(eq(fieldRole.id, id)).for('update');
      if (!current) return false;
      // Only the languages sent are rewritten: see `applyHumanEdit`.
      const texts = (field: 'name' | 'description') => {
        const edit = input[field];
        if (!edit) return {};
        const after = applyHumanEdit(translatedFrom(current, field), edit);
        return localizedSet(field, after.text, after.machineTranslated);
      };
      const updated = await tx
        .update(fieldRole)
        .set({
          ...texts('name'),
          ...texts('description'),
          ...(input.categories ? { categories: input.categories } : {}),
          ...(input.active === undefined ? {} : { active: input.active }),
          updatedAt: sql`now()`,
        })
        .where(eq(fieldRole.id, id))
        .returning({ id: fieldRole.id });
      if (updated.length !== 1) return false;
      const changed = Object.entries(input)
        .filter(([, value]) => value !== undefined)
        .map(([field]) => field);
      await recordAudit(tx, [
        {
          action: 'field_role.updated',
          actorId,
          targetId: id,
          data: { changed, ...(input.active === undefined ? {} : { active: input.active }) },
        },
      ]);
      return true;
    });
  }

  /** Staff of the municipality with their email, which lives in the main DB. */
  async listMembers(db: MunicipalityDb) {
    const members = await db.select().from(staff).orderBy(asc(staff.displayName));
    if (members.length === 0) return [];
    const emails = await this.mainDb
      .select({ id: account.id, email: account.email })
      .from(account)
      .where(
        inArray(
          account.id,
          members.map((member) => member.accountId),
        ),
      );
    const emailOf = new Map(emails.map((row) => [row.id, row.email]));
    return members.map((member) => ({ ...member, email: emailOf.get(member.accountId) ?? '' }));
  }

  private roleColumns() {
    return {
      id: fieldRole.id,
      nameEn: fieldRole.nameEn,
      nameAr: fieldRole.nameAr,
      nameFr: fieldRole.nameFr,
      nameI18n: fieldRole.nameI18n,
      nameMt: fieldRole.nameMt,
      descriptionEn: fieldRole.descriptionEn,
      descriptionAr: fieldRole.descriptionAr,
      descriptionFr: fieldRole.descriptionFr,
      descriptionI18n: fieldRole.descriptionI18n,
      descriptionMt: fieldRole.descriptionMt,
      categories: fieldRole.categories,
      active: fieldRole.active,
      createdAt: fieldRole.createdAt,
      updatedAt: fieldRole.updatedAt,
    };
  }
}
