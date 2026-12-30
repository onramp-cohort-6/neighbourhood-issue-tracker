import {
  AREAS_PER_MUNICIPALITY_MAX,
  DEFAULT_LOCALE,
  pickLocalized,
  type Area,
  type Boundary,
  type LocalizedText,
} from '@nit/shared';
import { asc, eq, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { recordAudit } from './audit/audit-writes.js';
import type { MunicipalityDb } from './client.js';
import { geoPoint } from './keyset.js';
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

/**
 * Each area's name in one language, for a sentence that has room for one: the platform's
 * first language that the area has a name in.
 */
export async function areaNames(db: Reader): Promise<Map<string, string>> {
  const { boundary: _outline, ...columns } = AREA_COLUMNS;
  const rows = await db.select(columns).from(area);
  return new Map(
    rows.map((row) => [
      row.id,
      pickLocalized(localizedFrom(row, 'name'), DEFAULT_LOCALE)?.value ?? row.id,
    ]),
  );
}

export async function findArea(db: Reader, id: string): Promise<Area | null> {
  const [row] = await db.select(AREA_COLUMNS).from(area).where(eq(area.id, id)).limit(1);
  return row ? toArea(row) : null;
}

/**
 * The smallest area that covers a point: a value for a query on a table of the same
 * municipality database. `location` is that table's column, or a point.
 */
export function areaIdAt(location: AnyColumn | SQL): SQL<string | null> {
  return sql<
    string | null
  >`(select a.id from area a where ST_Covers(a.boundary, ${location}) order by ST_Area(a.boundary), a.id limit 1)`;
}

/** True for the rows whose `location` is inside the area. No such area: no rows. */
export function isInArea(areaId: string, location: AnyColumn): SQL {
  return sql`exists (select 1 from area a where a.id = ${areaId} and ST_Covers(a.boundary, ${location}))`;
}

export async function areaIdOfPoint(
  db: Pick<MunicipalityDb, 'execute'>,
  point: { lat: number; lng: number },
): Promise<string | null> {
  const found = await db.execute<{ id: string | null }>(
    sql`select ${areaIdAt(geoPoint(point))} as id`,
  );
  return found.rows[0]?.id ?? null;
}

/**
 * One outline as PostGIS writes it, to hand to a query on another database: the public
 * list reads the index in the main database, which has no areas. Null: no such area.
 */
export async function areaOutline(db: Reader, id: string): Promise<string | null> {
  const [row] = await db
    .select({ outline: sql<string>`${area.boundary}::text` })
    .from(area)
    .where(eq(area.id, id))
    .limit(1);
  return row?.outline ?? null;
}

/** For a query on any database: the rows whose `location` an outline of `areaOutline` covers. */
export function isInOutline(outline: string, location: AnyColumn): SQL {
  return sql`ST_Covers(${outline}::geography, ${location})`;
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
