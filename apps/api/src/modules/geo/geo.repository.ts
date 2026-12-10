import { Inject, Injectable } from '@nestjs/common';
import { sql, type MainDb } from '@nit/db';
import type { LatLng, MunicipalitySummary } from '@nit/shared';
import { MAIN_DB } from '../../infra/database/database.module.js';

interface MunicipalityRow extends Record<string, unknown> {
  id: string;
  slug: string;
  name_ar: string;
  name_en: string;
}

@Injectable()
export class GeoRepository {
  constructor(@Inject(MAIN_DB) private readonly db: MainDb) {}

  /**
   * The active municipality whose boundary covers the point. Lebanese boundaries
   * overlap, so when several match, the smallest polygon wins. Uses the GIST index.
   */
  async findContaining(point: LatLng): Promise<MunicipalitySummary | null> {
    const result = await this.db.execute<MunicipalityRow>(sql`
      select id, slug, name_ar, name_en
      from municipality
      where status = 'active'
        and ST_Covers(boundary, ST_SetSRID(ST_MakePoint(${point.lng}, ${point.lat}), 4326)::geography)
      order by ST_Area(boundary) asc
      limit 1
    `);

    const row = result.rows[0];
    if (!row) return null;
    return { id: row.id, slug: row.slug, name: { ar: row.name_ar, en: row.name_en } };
  }
}
