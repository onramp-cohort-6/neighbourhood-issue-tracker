/**
 * MUNICIPALITY DATABASE: one per municipality. Issues, media, status history,
 * comments, upvotes, departments, categories, staff roles and the audit log.
 *
 * Only `tenant_meta` exists so far. The issue tables are added once the schema
 * Abdelhafiz is finalising has been reviewed.
 *
 * Keep this file free of relative imports: drizzle-kit loads it directly.
 */
import { pgTable, text } from 'drizzle-orm/pg-core';

/** Identifies the database, so a pool can be checked against the tenant it was opened for. */
export const tenantMeta = pgTable('tenant_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

export const TENANT_META_MUNICIPALITY_ID = 'municipality_id';
