import { Inject, Injectable } from '@nestjs/common';
import { asc, eq, mainSchema, toLocalizedText, type MainDb } from '@nit/db';
import type { MunicipalitySummary } from '@nit/shared';
import type { StoredBranding } from '../branding/branding.repository.js';
import { MAIN_DB } from '../../infra/database/database.module.js';

const { municipality } = mainSchema;

@Injectable()
export class TenantsRepository {
  constructor(@Inject(MAIN_DB) private readonly db: MainDb) {}

  async listActive(): Promise<(MunicipalitySummary & { branding: StoredBranding })[]> {
    const rows = await this.db
      .select({
        id: municipality.id,
        slug: municipality.slug,
        en: municipality.nameEn,
        ar: municipality.nameAr,
        fr: municipality.nameFr,
        i18n: municipality.nameI18n,
        themeColor: municipality.themeColor,
        logoPath: municipality.logoPath,
      })
      .from(municipality)
      .where(eq(municipality.status, 'active'))
      .orderBy(asc(municipality.slug));

    return rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      name: toLocalizedText(row),
      branding: { themeColor: row.themeColor, logoPath: row.logoPath },
    }));
  }
}
