import {
  AREAS_PER_MUNICIPALITY_MAX,
  type Area,
  type Boundary,
  type LocalizedText,
} from '@nit/shared';
import { asc, eq, sql } from 'drizzle-orm';
import { recordAudit } from './audit/audit-writes.js';
import type { MunicipalityDb } from './client.js';
import { localizedFrom, toLocalizedColumns } from './localized.js';
import { area } from './municipality/schema.js';
import { boundarySql } from './provisioning.js';

type Reader = Pick<MunicipalityDb, 'select'>;

const AREA_COLUMNS = {
  id: area.id,
  nameEn: area.nameEn,
  nameAr: area.nameAr,
  nameFr: area.nameFr,
  nameI18n: area.nameI18n,
  boundary: sql<Area['boundary']>`ST_AsGeoJSON(${area.boundary})::jsonb`,
};

const toArea = (row: {
  id: string;
  nameEn: string | null;
  nameAr: string | null;
  nameFr: string | null;
  nameI18n: Record<string, string>;
  boundary: Area['boundary'];
}): Area => ({ id: row.id, name: localizedFrom(row, 'name'), boundary: row.boundary }) as Area;

function nameColumns(name: LocalizedText) {
  const { en, ar, fr, i18n } = toLocalizedColumns(name);
  return { nameEn: en, nameAr: ar, nameFr: fr, nameI18n: i18n };
}

/** Every area of the municipality, oldest first. A short list: see the cap below. */
export async function listAreas(db: Reader): Promise<Area[]> {
  const rows = await db.select(AREA_COLUMNS).from(area).orderBy(asc(area.id));
  return rows.map(toArea);
}

export async function findArea(db: Reader, id: string): Promise<Area | null> {
  const [row] = await db.select(AREA_COLUMNS).from(area).where(eq(area.id, id)).limit(1);
  return row ? toArea(row) : null;
}

/**
 * Adds an area, unless the municipality has as many as it may have: then nothing is
 * written and the answer is false. One at a time, so two managers cannot pass the cap
 * together.
 */
export async function createArea(
  db: MunicipalityDb,
  input: { id: string; name: LocalizedText; boundary: Boundary },
  actorId: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('area'))`);
    const [{ count } = { count: 0 }] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(area);
    if (count >= AREAS_PER_MUNICIPALITY_MAX) return false;
    await tx
      .insert(area)
      .values({ id: input.id, ...nameColumns(input.name), boundary: boundarySql(input.boundary) });
    await recordAudit(tx, [{ action: 'area.created', actorId, targetId: input.id }]);
    return true;
  });
}

/** Rewrites the languages of the name that are sent, and the whole outline if one is. */
export async function updateArea(
  db: MunicipalityDb,
  id: string,
  input: { name?: LocalizedText; boundary?: Boundary },
  actorId: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    // Locked, so the languages kept are the ones the row has when it is written.
    const [current] = await tx.select().from(area).where(eq(area.id, id)).for('update');
    if (!current) return false;
    await tx
      .update(area)
      .set({
        ...(input.name ? nameColumns({ ...localizedFrom(current, 'name'), ...input.name }) : {}),
        ...(input.boundary ? { boundary: boundarySql(input.boundary) } : {}),
        updatedAt: sql`now()`,
      })
      .where(eq(area.id, id));
    const changed = (['name', 'boundary'] as const).filter((field) => input[field] !== undefined);
    await recordAudit(tx, [{ action: 'area.updated', actorId, targetId: id, data: { changed } }]);
    return true;
  });
}

/** Removes an area. Its name goes into the audit entry: afterwards it is nowhere else. */
export async function deleteArea(db: MunicipalityDb, id: string, actorId: string) {
  return db.transaction(async (tx) => {
    const [removed] = await tx.delete(area).where(eq(area.id, id)).returning();
    if (!removed) return false;
    await recordAudit(tx, [
      {
        action: 'area.deleted',
        actorId,
        targetId: id,
        data: { name: localizedFrom(removed, 'name') },
      },
    ]);
    return true;
  });
}
