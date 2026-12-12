import { Inject, Injectable } from '@nestjs/common';
import {
  asc,
  eq,
  inArray,
  mainSchema,
  municipalitySchema,
  sql,
  toLocalizedColumns,
  type FieldRoleRow,
  type MainDb,
  type MunicipalityDb,
  type StaffRow,
} from '@nit/db';
import type { IssueCategory, LocalizedText } from '@nit/shared';
import { MAIN_DB } from '../../infra/database/database.module.js';

const { fieldRole, staff } = municipalitySchema;
const { account } = mainSchema;

export type FieldRoleWithCount = FieldRoleRow & { memberCount: number };

function localizedSet(prefix: 'name' | 'description', text: LocalizedText) {
  const columns = toLocalizedColumns(text);
  return {
    [`${prefix}En`]: columns.en,
    [`${prefix}Ar`]: columns.ar,
    [`${prefix}Fr`]: columns.fr,
    [`${prefix}I18n`]: columns.i18n,
    // A person wrote every language sent: none is machine-translated.
    [`${prefix}Mt`]: [],
  };
}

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
        memberCount: sql<number>`(select count(*)::int from ${staff} s where s.field_role_id = ${fieldRole.id} and s.active)`,
      })
      .from(fieldRole)
      .orderBy(asc(fieldRole.id));
  }

  async role(db: MunicipalityDb, id: string): Promise<FieldRoleWithCount | null> {
    const [row] = await db
      .select({
        ...this.roleColumns(),
        memberCount: sql<number>`(select count(*)::int from ${staff} s where s.field_role_id = ${fieldRole.id} and s.active)`,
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
  ): Promise<void> {
    await db.insert(fieldRole).values({
      id: input.id,
      ...localizedSet('name', input.name),
      ...localizedSet('description', input.description),
      categories: input.categories,
    } as typeof fieldRole.$inferInsert);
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
  ): Promise<boolean> {
    const updated = await db
      .update(fieldRole)
      .set({
        ...(input.name ? localizedSet('name', input.name) : {}),
        ...(input.description ? localizedSet('description', input.description) : {}),
        ...(input.categories ? { categories: input.categories } : {}),
        ...(input.active === undefined ? {} : { active: input.active }),
        updatedAt: sql`now()`,
      })
      .where(eq(fieldRole.id, id))
      .returning({ id: fieldRole.id });
    return updated.length === 1;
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
