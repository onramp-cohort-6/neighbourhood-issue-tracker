/**
 * Column builders shared by both schemas, so every table spells the conventions the
 * same way. Keep this file free of relative imports: drizzle-kit loads it directly.
 */
import { sql, type SQL } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  jsonb,
  text,
  timestamp,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

/** PostGIS geography. Written with ST_* functions, read back with ST_X/ST_Y. */
export const geographyPoint = customType<{ data: string }>({
  dataType() {
    return 'geography(Point,4326)';
  },
});

export const geographyMultiPolygon = customType<{ data: string }>({
  dataType() {
    return 'geography(MultiPolygon,4326)';
  },
});

const textColumn = () => text();
const i18nColumn = () => jsonb().$type<Record<string, string>>().notNull().default({});
const mtColumn = () => text().array().notNull().default([]);

type LocalizedColumnBuilders<N extends string> = {
  [K in `${N}En` | `${N}Ar` | `${N}Fr`]: ReturnType<typeof textColumn>;
} & { [K in `${N}I18n`]: ReturnType<typeof i18nColumn> } & {
  [K in `${N}Mt`]: ReturnType<typeof mtColumn>;
};

/**
 * The five columns of a multilingual field (see `localized.ts`):
 * `<field>_en`, `<field>_ar`, `<field>_fr`, `<field>_i18n`, `<field>_mt`.
 *
 *   ...localizedColumns('title', 'title')
 */
export function localizedColumns<const N extends string>(
  key: N,
  column: string,
): LocalizedColumnBuilders<N> {
  return {
    [`${key}En`]: text(`${column}_en`),
    [`${key}Ar`]: text(`${column}_ar`),
    [`${key}Fr`]: text(`${column}_fr`),
    [`${key}I18n`]: jsonb(`${column}_i18n`).$type<Record<string, string>>().notNull().default({}),
    [`${key}Mt`]: text(`${column}_mt`).array().notNull().default([]),
  } as LocalizedColumnBuilders<N>;
}

/** `created_at` and `updated_at`, both set by the database. */
export function timestamps() {
  return {
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  };
}

export function timestampColumn(name: string) {
  return timestamp(name, { withTimezone: true });
}

export function flag(name: string, defaultValue: boolean) {
  return boolean(name).notNull().default(defaultValue);
}

/**
 * CHECK that a code column holds one of the allowed codes, so a typo or a stale client
 * can never store a status, category or role that the rest of the system does not know.
 * The values are constants from @nit/shared, never user input.
 */
export function oneOf(name: string, column: AnyPgColumn, values: readonly string[]) {
  const list = values.map((value) => `'${value.replaceAll("'", "''")}'`).join(', ');
  return check(name, sql`${column} in (${sql.raw(list)})`);
}

/** CHECK that a multilingual field has at least one language. */
export function anyLanguage(
  name: string,
  columns: { en: AnyPgColumn; ar: AnyPgColumn; fr: AnyPgColumn; i18n: AnyPgColumn },
): ReturnType<typeof check> {
  const condition: SQL = sql`num_nonnulls(${columns.en}, ${columns.ar}, ${columns.fr}) > 0 or ${columns.i18n} <> '{}'::jsonb`;
  return check(name, condition);
}
