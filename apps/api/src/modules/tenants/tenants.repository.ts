import { Inject, Injectable } from '@nestjs/common';
import { asc, eq, mainSchema, type MainDb } from '@nit/db';
import type { MunicipalitySummary } from '@nit/shared';
import { MAIN_DB } from '../../infra/database/database.module.js';

const { municipality } = mainSchema;

@Injectable()
export class TenantsRepository {
  constructor(@Inject(MAIN_DB) private readonly db: MainDb) {}

  async listActive(): Promise<MunicipalitySummary[]> {
    const rows = await this.db
      .select({
        id: municipality.id,
        slug: municipality.slug,
        nameAr: municipality.nameAr,
        nameEn: municipality.nameEn,
      })
      .from(municipality)
      .where(eq(municipality.status, 'active'))
      .orderBy(asc(municipality.nameEn));

    return rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      name: { ar: row.nameAr, en: row.nameEn },
    }));
  }
}
