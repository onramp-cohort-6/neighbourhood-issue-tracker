import { Inject, Injectable } from '@nestjs/common';
import {
  asc,
  boundarySql,
  eq,
  mainSchema,
  or,
  sql,
  toLocalizedColumns,
  toLocalizedText,
  type MainDb,
} from '@nit/db';
import type { AdminMunicipality, Boundary, LocalizedText, MunicipalityStatus } from '@nit/shared';
import { MAIN_DB } from '../../infra/database/database.module.js';

const { municipality } = mainSchema;

/** The municipality registry, as the platform admin sees it. Never exposes db_ref. */
@Injectable()
export class AdminMunicipalitiesRepository {
  constructor(@Inject(MAIN_DB) private readonly db: MainDb) {}

  async list(): Promise<AdminMunicipality[]> {
    const rows = await this.query().orderBy(asc(municipality.slug));
    return rows.map(toAdmin);
  }

  async find(id: string): Promise<AdminMunicipality | null> {
    const [row] = await this.query().where(eq(municipality.id, id));
    return row ? toAdmin(row) : null;
  }

  async slugOrIdTaken(slug: string, id: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: municipality.id })
      .from(municipality)
      .where(or(eq(municipality.slug, slug), eq(municipality.id, id)))
      .limit(1);
    return row !== undefined;
  }

  async update(
    id: string,
    set: { name?: LocalizedText; boundary?: Boundary; status?: MunicipalityStatus },
  ): Promise<void> {
    const name = set.name ? toLocalizedColumns(set.name) : null;
    await this.db
      .update(municipality)
      .set({
        ...(name ? { nameEn: name.en, nameAr: name.ar, nameFr: name.fr, nameI18n: name.i18n } : {}),
        ...(set.boundary ? { boundary: boundarySql(set.boundary) } : {}),
        ...(set.status ? { status: set.status } : {}),
        updatedAt: sql`now()`,
      })
      .where(eq(municipality.id, id));
  }

  private query() {
    return this.db
      .select({
        id: municipality.id,
        slug: municipality.slug,
        en: municipality.nameEn,
        ar: municipality.nameAr,
        fr: municipality.nameFr,
        i18n: municipality.nameI18n,
        status: municipality.status,
        hasBoundary: sql<boolean>`${municipality.boundary} is not null`,
        // Written out in full: inside a subquery an unqualified column would bind to `a`.
        staffCount: sql<number>`(select count(*)::int from account a where a.municipality_id = municipality.id)`,
        createdAt: municipality.createdAt,
      })
      .from(municipality)
      .$dynamic();
  }
}

function toAdmin(row: {
  id: string;
  slug: string;
  en: string | null;
  ar: string | null;
  fr: string | null;
  i18n: Record<string, string>;
  status: MunicipalityStatus;
  hasBoundary: boolean;
  staffCount: number;
  createdAt: Date;
}): AdminMunicipality {
  return {
    id: row.id,
    slug: row.slug,
    name: toLocalizedText(row),
    status: row.status,
    hasBoundary: row.hasBoundary,
    staffCount: row.staffCount,
    createdAt: row.createdAt.toISOString(),
  };
}
