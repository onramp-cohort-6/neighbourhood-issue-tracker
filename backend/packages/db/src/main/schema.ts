/**
 * MAIN DATABASE: platform-wide data.
 *
 * - municipality   the registry: names, boundary, branding, where its database lives
 * - platform_setting the platform's own branding (one row)
 * - account        staff sign-in (every role); which municipality each works for
 * - auth_session   refresh tokens, rotated on use
 * - account_token  one-time setup links: invitations and password resets
 * - issue_follower email addresses that follow an issue, until it is closed
 * - report         what residents send, before and after routing. Holds the only
 *                  link to a device, so resident data never reaches a municipality
 * - issue_index    a copy of every municipality's issues, kept in sync by the worker
 *                  from each municipality's outbox. Read by the public map, the
 *                  master admin and "my reports"; never written by the API
 *
 * drizzle-kit loads this file directly: import only `../columns.js` (no other
 * relative imports).
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import {
  ACCOUNT_STATUSES,
  ACCOUNT_TOKEN_PURPOSES,
  CORE_LOCALES,
  type CoreLocale,
  MUNICIPALITY_STATUSES,
  type AccountStatus,
  type AccountTokenPurpose,
  type MunicipalityStatus,
  ISSUE_CATEGORIES,
  ISSUE_SEVERITIES,
  ISSUE_STATUSES,
  REPORT_STATUSES,
  STAFF_ROLES,
  type IssueCategory,
  type IssueSeverity,
  type IssueStatus,
  type PhotoContentType,
  type ReportStatus,
  type StaffRole,
} from '@nit/shared';
import {
  anyLanguage,
  flag,
  geographyMultiPolygon,
  geographyPoint,
  localizedColumns,
  oneOf,
  timestampColumn,
  timestamps,
} from '../columns.js';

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

export { MUNICIPALITY_STATUSES, type MunicipalityStatus };

export const municipality = pgTable(
  'municipality',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull().unique(),
    // Multilingual field: see src/localized.ts for the convention.
    ...localizedColumns('name', 'name'),
    status: text('status').$type<MunicipalityStatus>().notNull().default('onboarding'),
    dbRef: jsonb('db_ref').$type<DbRef>().notNull(),
    boundary: geographyMultiPolygon('boundary'),
    // Branding (see @nit/shared branding.ts). The logo is an object key, never a URL.
    themeColor: text('theme_color'),
    logoPath: text('logo_path'),
    ...timestamps(),
  },
  (t) => [
    index('municipality_boundary_gix').using('gist', t.boundary),
    index('municipality_active_idx')
      .on(t.status)
      .where(sql`${t.status} = 'active'`),
    anyLanguage('municipality_name_present', {
      en: t.nameEn,
      ar: t.nameAr,
      fr: t.nameFr,
      i18n: t.nameI18n,
    }),
    oneOf('municipality_status_valid', t.status, MUNICIPALITY_STATUSES),
  ],
);

/**
 * The platform's own logo and colour, for the sign-in page and the platform admin.
 * One row, created on the first change.
 */
export const platformSetting = pgTable('platform_setting', {
  id: text('id').primaryKey(),
  themeColor: text('theme_color'),
  logoPath: text('logo_path'),
  ...timestamps(),
});

export type Municipality = typeof municipality.$inferSelect;
export type NewMunicipality = typeof municipality.$inferInsert;

export { ACCOUNT_STATUSES, type AccountStatus };

/**
 * Staff accounts. Here, not in the municipality database, because sign-in must find
 * the account before it knows the municipality. What a person does inside their
 * municipality (field role, assignments) lives in that municipality's `staff` table.
 */
export const account = pgTable(
  'account',
  {
    id: text('id').primaryKey(),
    /** Always lower case. */
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    displayName: text('display_name').notNull(),
    role: text('role').$type<StaffRole>().notNull(),
    municipalityId: text('municipality_id').references(() => municipality.id),
    status: text('status').$type<AccountStatus>().notNull().default('active'),
    lastSignInAt: timestampColumn('last_sign_in_at'),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('account_email_key').on(t.email),
    index('account_municipality_idx').on(t.municipalityId),
    check('account_email_lower', sql`${t.email} = lower(${t.email})`),
    oneOf('account_role_valid', t.role, STAFF_ROLES),
    oneOf('account_status_valid', t.status, ACCOUNT_STATUSES),
    // A master admin works across municipalities; everyone else for exactly one.
    check('account_role_scope', sql`(${t.role} = 'master_admin') = (${t.municipalityId} is null)`),
  ],
);

export type Account = typeof account.$inferSelect;

/**
 * One signed-in device of a staff member. Only hashes of refresh tokens are stored.
 * `previous_token_hash` catches reuse: a rotated-out token presented again means it
 * leaked, and the session is revoked.
 */
export const authSession = pgTable(
  'auth_session',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    previousTokenHash: text('previous_token_hash'),
    expiresAt: timestampColumn('expires_at').notNull(),
    revokedAt: timestampColumn('revoked_at'),
    lastUsedAt: timestampColumn('last_used_at').notNull().defaultNow(),
    createdAt: timestampColumn('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('auth_session_account_idx').on(t.accountId),
    index('auth_session_expires_idx').on(t.expiresAt),
  ],
);

/**
 * One-time setup links (invitation or password reset). Only a hash of the secret is
 * stored; using the link marks it used. Asking for a new link voids the older ones.
 */
export const accountToken = pgTable(
  'account_token',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'cascade' }),
    purpose: text('purpose').$type<AccountTokenPurpose>().notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestampColumn('expires_at').notNull(),
    usedAt: timestampColumn('used_at'),
    createdAt: timestampColumn('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('account_token_account_idx').on(t.accountId),
    oneOf('account_token_purpose_valid', t.purpose, ACCOUNT_TOKEN_PURPOSES),
  ],
);

export interface StoredPhoto {
  path: string;
  contentType: PhotoContentType;
  /** Size as uploaded; the worker may since have stored a smaller version. */
  bytes: number;
}

/**
 * Every report a resident sends. Written by the API at intake, then updated by the
 * worker when it becomes an issue (or an upvote on one) in a municipality database.
 */
export const report = pgTable(
  'report',
  {
    id: text('id').primaryKey(),
    refCode: text('ref_code').notNull(),
    /** Random part of the device ID. Never sent to a municipality. */
    deviceKey: text('device_key').notNull(),
    /** Set at intake from the boundary. Null: no municipality covers the point. */
    municipalityId: text('municipality_id').references(() => municipality.id),
    location: geographyPoint('location').notNull(),
    description: text('description'),
    /** The category the resident chose on the form, if any. The AI's is on the issue. */
    category: text('category').$type<IssueCategory>(),
    locale: text('locale').notNull(),
    photos: jsonb('photos').$type<StoredPhoto[]>().notNull(),
    /** The resident saw the open issues nearby and said this is a different one. */
    separate: boolean('separate').notNull().default(false),
    /** Asked to follow the resulting issue. Personal data: cleared once the report is processed. */
    followEmail: text('follow_email'),
    status: text('status').$type<ReportStatus>().notNull().default('received'),
    /** The issue it became, or was added to. Set once routed. */
    issueId: text('issue_id'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    createdAt: timestampColumn('created_at').notNull().defaultNow(),
    /** When a municipality got it from the unassigned pool: its jobs are spaced from here. */
    adoptedAt: timestampColumn('adopted_at'),
    routedAt: timestampColumn('routed_at'),
  },
  (t) => [
    uniqueIndex('report_ref_code_key').on(t.refCode),
    // "My reports", newest first: IDs sort by time.
    index('report_device_idx').on(t.deviceKey, t.id),
    // The sweep that re-enqueues stuck reports reads only these.
    index('report_received_idx')
      .on(t.createdAt)
      .where(sql`${t.status} = 'received'`),
    index('report_unassigned_idx')
      .on(t.createdAt)
      .where(sql`${t.status} = 'unassigned'`),
    index('report_issue_idx').on(t.municipalityId, t.issueId),
    check('report_photo_count', sql`jsonb_array_length(${t.photos}) between 1 and 3`),
    oneOf('report_status_valid', t.status, REPORT_STATUSES),
    oneOf('report_category_valid', t.category, ISSUE_CATEGORIES),
  ],
);

export type Report = typeof report.$inferSelect;

/**
 * Who follows an issue by email. Personal data: read only to send an email, never returned
 * by a route, deleted when the issue is closed. Only a hash of the unsubscribe token is kept.
 */
export const issueFollower = pgTable(
  'issue_follower',
  {
    id: text('id').primaryKey(),
    municipalityId: text('municipality_id')
      .notNull()
      .references(() => municipality.id, { onDelete: 'cascade' }),
    issueId: text('issue_id').notNull(),
    email: text('email').notNull(),
    locale: text('locale').$type<CoreLocale>().notNull(),
    tokenHash: text('token_hash').notNull(),
    /** The outbox row of the last change emailed, so a job run twice sends nothing twice. */
    notifiedChange: bigint('notified_change', { mode: 'number' }).notNull().default(0),
    /**
     * When the address confirmed the follow, or when it was added if no confirmation was
     * asked for. Null: nothing but the confirmation email is sent to it.
     */
    confirmedAt: timestampColumn('confirmed_at'),
    createdAt: timestampColumn('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('issue_follower_issue_email_key').on(t.issueId, t.email),
    uniqueIndex('issue_follower_token_key').on(t.tokenHash),
    oneOf('issue_follower_locale_valid', t.locale, CORE_LOCALES),
  ],
);

/**
 * Read model of every issue on the platform, one row per issue. The worker copies
 * changes in from each municipality's outbox. `source_version` makes the copy safe to
 * repeat and to receive out of order: an older version never overwrites a newer one.
 */
export const issueIndex = pgTable(
  'issue_index',
  {
    municipalityId: text('municipality_id')
      .notNull()
      .references(() => municipality.id),
    issueId: text('issue_id').notNull(),
    refCode: text('ref_code').notNull(),
    status: text('status').$type<IssueStatus>().notNull(),
    category: text('category').$type<IssueCategory>().notNull(),
    severity: text('severity').$type<IssueSeverity>().notNull(),
    titleEn: text('title_en'),
    titleAr: text('title_ar'),
    titleFr: text('title_fr'),
    titleI18n: jsonb('title_i18n').$type<Record<string, string>>().notNull().default({}),
    location: geographyPoint('location').notNull(),
    upvoteCount: integer('upvote_count').notNull().default(0),
    needsReview: flag('needs_review', false),
    /** Not shown to residents yet, whatever its status. See `issue.held_back`. */
    heldBack: flag('held_back', false),
    reportedAt: timestampColumn('reported_at').notNull(),
    resolvedAt: timestampColumn('resolved_at'),
    updatedAt: timestampColumn('updated_at').notNull(),
    sourceVersion: integer('source_version').notNull(),
    syncedAt: timestampColumn('synced_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.municipalityId, t.issueId] }),
    index('issue_index_public_gix')
      .using('gist', t.location)
      .where(sql`${t.status} in ('reported', 'acknowledged', 'in_progress', 'resolved')`),
    index('issue_index_status_idx').on(t.municipalityId, t.status),
    // The public list: newest first (IDs sort by time), and most upvoted first. The first
    // one also finds an issue by its ID alone.
    index('issue_index_public_newest_idx')
      .on(t.issueId)
      .where(sql`${t.status} in ('reported', 'acknowledged', 'in_progress', 'resolved')`),
    index('issue_index_public_upvoted_idx')
      .on(t.upvoteCount, t.issueId)
      .where(sql`${t.status} in ('reported', 'acknowledged', 'in_progress', 'resolved')`),
    oneOf('issue_index_status_valid', t.status, ISSUE_STATUSES),
    oneOf('issue_index_category_valid', t.category, ISSUE_CATEGORIES),
    oneOf('issue_index_severity_valid', t.severity, ISSUE_SEVERITIES),
  ],
);

export type IssueIndexRow = typeof issueIndex.$inferSelect;
