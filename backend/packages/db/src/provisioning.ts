import type { Boundary, LocalizedText } from '@nit/shared';
import { eq, or, sql, type SQL } from 'drizzle-orm';
import type { Pool } from 'pg';
import {
  createMunicipalityDb,
  type MainDb,
  type MunicipalityDb,
  type SecretResolver,
} from './client.js';
import { toLocalizedColumns } from './localized.js';
import { municipality, type DbRef, type MunicipalityStatus } from './main/schema.js';
import { migrateMunicipality } from './migrate.js';
import { TENANT_META_MUNICIPALITY_ID, tenantMeta } from './municipality/schema.js';

/**
 * MUNICIPALITY PROVISIONING
 *
 * A municipality is a registry row in the main database plus a database of its own.
 * Provisioning is idempotent: run it again after a failure and it finishes the job.
 *
 *   1. create the database (if missing)
 *   2. register it in the main database as `onboarding`
 *   3. apply the municipality migrations
 *   4. stamp the database with its municipality ID, so a mis-pointed db_ref is caught
 *
 * It becomes visible to residents and staff only when an admin activates it.
 */

/** Database names are built from the slug, never taken from input as-is. */
const DATABASE_NAME = /^nit_mun_[a-z0-9_]{3,40}$/;

export function municipalityIdOf(slug: string): string {
  return `mun_${slug}`;
}

export function databaseNameOf(slug: string): string {
  return `nit_mun_${slug.replaceAll('-', '_')}`;
}

/** Same server as the main database, own database, password from a named secret. */
export function dbRefFor(mainDatabaseUrl: string, database: string, passwordSecret: string): DbRef {
  const url = new URL(mainDatabaseUrl);
  return {
    host: url.hostname,
    port: Number(url.port || 5432),
    database,
    user: decodeURIComponent(url.username),
    passwordSecret,
  };
}

/** Boundary as a PostGIS value. Accepts GeoJSON (API) or WKT (seed). */
export function boundarySql(boundary: Boundary | { wkt: string }): SQL {
  return 'wkt' in boundary
    ? sql`ST_Multi(ST_GeomFromText(${boundary.wkt}, 4326))::geography`
    : sql`ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(boundary)}), 4326))::geography`;
}

/** True when PostGIS considers the shape a valid polygon (no self-intersections). */
export async function isValidBoundary(
  db: Pick<MainDb, 'execute'> | Pick<MunicipalityDb, 'execute'>,
  boundary: Boundary,
): Promise<boolean> {
  const result = await db.execute<{ valid: boolean }>(
    sql`select ST_IsValid(ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(boundary)}), 4326)) as valid`,
  );
  return result.rows[0]?.valid === true;
}

/** What an outline would do for a municipality, worked out without storing anything. */
export interface BoundaryCheck {
  municipality: { id: string; slug: string; status: MunicipalityStatus; hasBoundary: boolean };
  /** False when the outline crosses itself; the area and the count are then zero. */
  valid: boolean;
  areaKm2: number;
  /** Reports no municipality covered, at places this outline covers. */
  waitingReports: number;
}

/** Checks an outline for the municipality with this ID or slug. Null: no such municipality. */
export async function checkBoundaryFor(
  mainDb: MainDb,
  idOrSlug: string,
  boundary: Boundary,
): Promise<BoundaryCheck | null> {
  const [found] = await mainDb
    .select({
      id: municipality.id,
      slug: municipality.slug,
      status: municipality.status,
      hasBoundary: sql<boolean>`${municipality.boundary} is not null`,
    })
    .from(municipality)
    .where(or(eq(municipality.id, idOrSlug), eq(municipality.slug, idOrSlug)))
    .limit(1);
  if (!found) return null;
  if (!(await isValidBoundary(mainDb, boundary))) {
    return { municipality: found, valid: false, areaKm2: 0, waitingReports: 0 };
  }
  const result = await mainDb.execute<{ area_km2: number; waiting: number }>(sql`
    with outline as (select ${boundarySql(boundary)} as shape)
    select
      (ST_Area(outline.shape) / 1000000)::float8 as area_km2,
      (
        select count(*)::int
        from report r
        where r.status = 'unassigned' and ST_Covers(outline.shape, r.location)
      ) as waiting
    from outline
  `);
  const row = result.rows[0];
  return {
    municipality: found,
    valid: true,
    areaKm2: Number(row?.area_km2 ?? 0),
    waitingReports: Number(row?.waiting ?? 0),
  };
}

/** Stores the outline. Reports are routed by it from the next request on. */
export async function storeBoundary(
  mainDb: MainDb,
  municipalityId: string,
  boundary: Boundary,
): Promise<void> {
  await mainDb
    .update(municipality)
    .set({ boundary: boundarySql(boundary), updatedAt: sql`now()` })
    .where(eq(municipality.id, municipalityId));
}

export interface ProvisionInput {
  slug: string;
  name: LocalizedText;
  boundary?: Boundary | { wkt: string };
  /** Usually from `dbRefFor`. */
  dbRef: DbRef;
}

export async function provisionMunicipality(
  main: { pool: Pool; db: MainDb },
  resolveSecret: SecretResolver,
  input: ProvisionInput,
): Promise<{ id: string; created: boolean }> {
  const id = municipalityIdOf(input.slug);
  if (!DATABASE_NAME.test(input.dbRef.database)) {
    throw new Error(`Refusing to create database "${input.dbRef.database}"`);
  }

  const exists = await main.pool.query('select 1 from pg_database where datname = $1', [
    input.dbRef.database,
  ]);
  if (exists.rowCount === 0) {
    // Identifier checked against DATABASE_NAME above; CREATE DATABASE cannot take a parameter.
    await main.pool.query(`create database "${input.dbRef.database}"`);
  }

  const name = toLocalizedColumns(input.name);
  const inserted = await main.db
    .insert(municipality)
    .values({
      id,
      slug: input.slug,
      nameEn: name.en,
      nameAr: name.ar,
      nameFr: name.fr,
      nameI18n: name.i18n,
      status: 'onboarding',
      dbRef: input.dbRef,
      boundary: input.boundary ? boundarySql(input.boundary) : null,
    })
    .onConflictDoNothing({ target: municipality.id })
    .returning({ id: municipality.id });

  const tenant = createMunicipalityDb(input.dbRef, resolveSecret, { max: 1 });
  try {
    await migrateMunicipality(tenant.pool);
    await tenant.db
      .insert(tenantMeta)
      .values({ key: TENANT_META_MUNICIPALITY_ID, value: id })
      .onConflictDoUpdate({ target: tenantMeta.key, set: { value: id } });
  } finally {
    await tenant.pool.end();
  }
  return { id, created: inserted.length === 1 };
}

/** The municipality's own registry row, for setting status after provisioning. */
export async function setMunicipalityStatus(
  db: MainDb,
  id: string,
  status: 'onboarding' | 'active' | 'suspended',
): Promise<void> {
  await db
    .update(municipality)
    .set({ status, updatedAt: sql`now()` })
    .where(eq(municipality.id, id));
}
