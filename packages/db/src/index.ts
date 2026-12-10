// Re-exported so apps build queries with the same drizzle-orm instance as the clients.
export { and, asc, desc, eq, sql } from 'drizzle-orm';
export * from './client.js';
export * from './env.js';
export * from './localized.js';
export * from './migrate.js';
export * from './tenant-db-provider.js';
export * as mainSchema from './main/schema.js';
export * as municipalitySchema from './municipality/schema.js';
export type { DbRef, Municipality, MunicipalityStatus, NewMunicipality } from './main/schema.js';
