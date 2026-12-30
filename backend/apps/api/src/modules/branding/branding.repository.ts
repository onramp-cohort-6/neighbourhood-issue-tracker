import { Inject, Injectable } from '@nestjs/common';
import { eq, mainSchema, type MainDb } from '@nit/db';
import { MAIN_DB } from '../../infra/database/database.module.js';

const { municipality, platformSetting } = mainSchema;

/** The single row of `platform_setting`. */
const PLATFORM_ROW = 'platform';

export interface StoredBranding {
  themeColor: string | null;
  logoPath: string | null;
}

/** Whose branding: one municipality, or the platform itself. */
export type BrandingOwner = { municipalityId: string } | 'platform';

/** Branding lives in the main database: it is shown before anyone signs in. */
@Injectable()
export class BrandingRepository {
  constructor(@Inject(MAIN_DB) private readonly db: MainDb) {}

  /** Null: no such municipality. The platform always has branding, empty until set. */
  async find(owner: BrandingOwner): Promise<StoredBranding | null> {
    if (owner === 'platform') {
      const [row] = await this.db
        .select({ themeColor: platformSetting.themeColor, logoPath: platformSetting.logoPath })
        .from(platformSetting)
        .where(eq(platformSetting.id, PLATFORM_ROW));
      return row ?? { themeColor: null, logoPath: null };
    }
    const [row] = await this.db
      .select({ themeColor: municipality.themeColor, logoPath: municipality.logoPath })
      .from(municipality)
      .where(eq(municipality.id, owner.municipalityId));
    return row ?? null;
  }

  async save(owner: BrandingOwner, change: Partial<StoredBranding>): Promise<void> {
    const values = { ...change, updatedAt: new Date() };
    if (owner === 'platform') {
      await this.db
        .insert(platformSetting)
        .values({ id: PLATFORM_ROW, ...values })
        .onConflictDoUpdate({ target: platformSetting.id, set: values });
      return;
    }
    await this.db.update(municipality).set(values).where(eq(municipality.id, owner.municipalityId));
  }
}
