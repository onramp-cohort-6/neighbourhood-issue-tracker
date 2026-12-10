/**
 * MAIN DATABASE: platform-wide data. The municipality registry and boundaries now;
 * devices, usage counters, accounts, the issue index and the unassigned pool next.
 *
 * Keep this file free of relative imports: drizzle-kit loads it directly.
 */
import { sql } from 'drizzle-orm';
import { customType, index, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * Where a municipality's own database lives. Every municipality has its own database;
 * locally they share one server, in production each can sit on its own.
 * The password is never stored: `passwordSecret` names the secret that holds it.
 */
export interface DbRef {
  host: string;
  port: number;
  database: string;
  user: string;
  passwordSecret: string;
}

export const MUNICIPALITY_STATUSES = ['onboarding', 'active', 'suspended'] as const;
export type MunicipalityStatus = (typeof MUNICIPALITY_STATUSES)[number];

/** PostGIS geography. Written with ST_* functions, read back as EWKB hex. */
const multiPolygon = customType<{ data: string }>({
  dataType() {
    return 'geography(MultiPolygon,4326)';
  },
});

export const municipality = pgTable(
  'municipality',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull().unique(),
    nameAr: text('name_ar').notNull(),
    nameEn: text('name_en').notNull(),
    status: text('status').$type<MunicipalityStatus>().notNull().default('onboarding'),
    dbRef: jsonb('db_ref').$type<DbRef>().notNull(),
    boundary: multiPolygon('boundary'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('municipality_boundary_gix').using('gist', t.boundary),
    index('municipality_active_idx')
      .on(t.status)
      .where(sql`${t.status} = 'active'`),
  ],
);

export type Municipality = typeof municipality.$inferSelect;
export type NewMunicipality = typeof municipality.$inferInsert;
