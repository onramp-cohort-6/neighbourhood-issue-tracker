/**
 * MUNICIPALITY DATABASE: one per municipality, all with these tables.
 *
 * - field_role    jobs field officers hold ("Roads and sidewalks"); issues route to them
 * - staff         who works here, and in which field role (accounts are in the main DB)
 * - area          named parts of the municipality, each with its outline
 * - issue         the tickets staff work on
 * - issue_report  every resident report that became, or was merged into, an issue
 * - issue_media   photos: the resident's, and the proof of the fix
 * - issue_event   append-only history of each issue
 * - audit_log     append-only record of every change staff made: who, what, when
 * - outbox        changes waiting to be copied to the main DB's issue index
 * - digest        one row per week: the week's figures and a summary of them
 *
 * Every write to an issue happens in one transaction with its history entry and its
 * outbox row (see `issues/issue-writes.ts`), so the index can never miss a change.
 *
 * drizzle-kit loads this file directly: import only `../columns.js` (no other
 * relative imports).
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  vector,
} from 'drizzle-orm/pg-core';
import {
  ACTOR_TYPES,
  AUDIT_ACTIONS,
  AUDIT_TARGET_TYPES,
  EMBEDDING_DIMENSIONS,
  ISSUE_CATEGORIES,
  ISSUE_EVENT_TYPES,
  ISSUE_SEVERITIES,
  ISSUE_STATUSES,
  TENANT_SCOPED_ROLES,
  type ActorType,
  type AuditAction,
  type AuditTargetType,
  type DigestFigures,
  type DigestHighlight,
  type IssueCategory,
  type IssueEventType,
  type IssueSeverity,
  type IssueStatus,
  type PhotoContentType,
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

/** Identifies the database, so a pool can be checked against the tenant it was opened for. */
export const tenantMeta = pgTable('tenant_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

export const TENANT_META_MUNICIPALITY_ID = 'municipality_id';

export const fieldRole = pgTable(
  'field_role',
  {
    id: text('id').primaryKey(),
    ...localizedColumns('name', 'name'),
    ...localizedColumns('description', 'description'),
    categories: text('categories').array().$type<IssueCategory[]>().notNull().default([]),
    active: flag('active', true),
    ...timestamps(),
  },
  (t) => [
    anyLanguage('field_role_name_present', {
      en: t.nameEn,
      ar: t.nameAr,
      fr: t.nameFr,
      i18n: t.nameI18n,
    }),
    anyLanguage('field_role_description_present', {
      en: t.descriptionEn,
      ar: t.descriptionAr,
      fr: t.descriptionFr,
      i18n: t.descriptionI18n,
    }),
    check(
      'field_role_categories_valid',
      sql`${t.categories} <@ array[${sql.raw(ISSUE_CATEGORIES.map((c) => `'${c}'`).join(', '))}]::text[]`,
    ),
  ],
);

export type FieldRoleRow = typeof fieldRole.$inferSelect;

/** Staff of this municipality. `account_id` is the account in the main DB. */
export const staff = pgTable(
  'staff',
  {
    accountId: text('account_id').primaryKey(),
    displayName: text('display_name').notNull(),
    role: text('role').$type<Exclude<StaffRole, 'master_admin'>>().notNull(),
    fieldRoleId: text('field_role_id').references(() => fieldRole.id),
    active: flag('active', true),
    ...timestamps(),
  },
  (t) => [
    index('staff_field_role_idx').on(t.fieldRoleId),
    oneOf('staff_role_valid', t.role, TENANT_SCOPED_ROLES),
  ],
);

export type StaffRow = typeof staff.$inferSelect;

/**
 * A named part of the municipality, drawn by its managers. Nothing points at an area: an
 * issue is in the areas whose outline covers its point, asked when it is read. So an
 * outline can be redrawn or removed without touching an issue. Names are a person's
 * words in every language: place names are not machine-translated.
 */
export const area = pgTable(
  'area',
  {
    id: text('id').primaryKey(),
    nameEn: text('name_en'),
    nameAr: text('name_ar'),
    nameFr: text('name_fr'),
    nameI18n: jsonb('name_i18n').$type<Record<string, string>>().notNull().default({}),
    boundary: geographyMultiPolygon('boundary').notNull(),
    ...timestamps(),
  },
  (t) => [
    index('area_boundary_gix').using('gist', t.boundary),
    anyLanguage('area_name_present', {
      en: t.nameEn,
      ar: t.nameAr,
      fr: t.nameFr,
      i18n: t.nameI18n,
    }),
  ],
);

export type AreaRow = typeof area.$inferSelect;

export const issue = pgTable(
  'issue',
  {
    id: text('id').primaryKey(),
    refCode: text('ref_code').notNull(),
    status: text('status').$type<IssueStatus>().notNull().default('reported'),
    category: text('category').$type<IssueCategory>().notNull(),
    severity: text('severity').$type<IssueSeverity>().notNull(),
    ...localizedColumns('title', 'title'),
    ...localizedColumns('description', 'description'),
    location: geographyPoint('location').notNull(),
    fieldRoleId: text('field_role_id').references(() => fieldRole.id),
    assigneeId: text('assignee_id').references(() => staff.accountId),
    upvoteCount: integer('upvote_count').notNull().default(0),
    /** Hazard codes the AI saw in the report (HAZARDS in @nit/shared). Feed the priority. */
    hazards: jsonb('hazards').$type<string[]>().notNull().default([]),
    /** 0 to 100: which open issue to look at first. Recomputed when its inputs change. */
    priorityScore: integer('priority_score').notNull().default(0),
    /** The AI could not classify it; staff should check category and severity. */
    needsReview: flag('needs_review', false),
    /**
     * Not shown to residents yet: nobody has checked it (its analysis failed, the report
     * gave the AI orders, or the AI saw no civic issue). Cleared by a later analysis that
     * finds a civic issue, or by any change a staff member makes; never set again.
     */
    heldBack: flag('held_back', false),
    /** What the resident chose on the report form, if anything. Never changed afterwards. */
    residentCategory: text('resident_category').$type<IssueCategory>(),
    /**
     * The issue as a vector, from the AI's analysis of the report that created it, and the
     * model that made it. Null without AI. Compared by cosine distance in the duplicate
     * check, only with vectors of the same model.
     */
    embedding: vector('embedding', { dimensions: EMBEDDING_DIMENSIONS }),
    embeddingModel: text('embedding_model'),
    /** Optimistic locking: every update bumps it, a stale one gets VERSION_CONFLICT. */
    version: integer('version').notNull().default(1),
    reportedAt: timestampColumn('reported_at').notNull(),
    resolvedAt: timestampColumn('resolved_at'),
    /**
     * "Is it still there?": residents' answers since staff last changed the status, when a
     * resident last said yes (the issue is due for a check again some days later), the last
     * answer, and when the followers were last asked by email.
     */
    stillThereYes: integer('still_there_yes').notNull().default(0),
    stillThereNo: integer('still_there_no').notNull().default(0),
    confirmedAt: timestampColumn('confirmed_at'),
    stillThereAnswerAt: timestampColumn('still_there_answer_at'),
    stillThereAskedAt: timestampColumn('still_there_asked_at'),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('issue_ref_code_key').on(t.refCode),
    // Staff queues: by status, newest first (IDs sort by time).
    index('issue_status_idx').on(t.status, t.id),
    index('issue_field_role_idx').on(t.fieldRoleId, t.status, t.id),
    index('issue_assignee_idx').on(t.assigneeId, t.status),
    // The staff list sorted by priority.
    index('issue_priority_idx').on(t.priorityScore, t.id),
    // Duplicate search only looks at open issues.
    index('issue_open_gix')
      .using('gist', t.location)
      .where(sql`${t.status} in ('reported', 'acknowledged', 'in_progress')`),
    check(
      'issue_embedding_has_model',
      sql`(${t.embedding} is null) = (${t.embeddingModel} is null)`,
    ),
    anyLanguage('issue_title_present', {
      en: t.titleEn,
      ar: t.titleAr,
      fr: t.titleFr,
      i18n: t.titleI18n,
    }),
    oneOf('issue_status_valid', t.status, ISSUE_STATUSES),
    oneOf('issue_category_valid', t.category, ISSUE_CATEGORIES),
    oneOf('issue_resident_category_valid', t.residentCategory, ISSUE_CATEGORIES),
    oneOf('issue_severity_valid', t.severity, ISSUE_SEVERITIES),
    check('issue_version_positive', sql`${t.version} > 0`),
    check('issue_upvotes_non_negative', sql`${t.upvoteCount} >= 0`),
    check('issue_priority_range', sql`${t.priorityScore} between 0 and 100`),
  ],
);

export type IssueRow = typeof issue.$inferSelect;

/**
 * Links reports to issues. `report_id` is the primary key, so processing the same
 * report twice can never add a second upvote.
 */
export const issueReport = pgTable(
  'issue_report',
  {
    reportId: text('report_id').primaryKey(),
    issueId: text('issue_id')
      .notNull()
      .references(() => issue.id, { onDelete: 'cascade' }),
    /** True for the report that created the issue; false for later upvotes. */
    original: flag('original', false),
    createdAt: timestampColumn('created_at').notNull().defaultNow(),
  },
  (t) => [index('issue_report_issue_idx').on(t.issueId)],
);

export const MEDIA_KINDS = ['report', 'resolution'] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

export const issueMedia = pgTable(
  'issue_media',
  {
    id: text('id').primaryKey(),
    issueId: text('issue_id')
      .notNull()
      .references(() => issue.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<MediaKind>().notNull(),
    path: text('path').notNull(),
    contentType: text('content_type').$type<PhotoContentType>().notNull(),
    bytes: integer('bytes').notNull(),
    createdAt: timestampColumn('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('issue_media_issue_idx').on(t.issueId),
    // Every stored photo has its own key; the daily orphan sweep looks keys up here.
    uniqueIndex('issue_media_path_key').on(t.path),
    oneOf('issue_media_kind_valid', t.kind, MEDIA_KINDS),
  ],
);

/**
 * Append-only. Never updated; leaves only with its issue (a transfer takes it along), or
 * when a resident takes their support back.
 */
export const issueEvent = pgTable(
  'issue_event',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    issueId: text('issue_id')
      .notNull()
      .references(() => issue.id, { onDelete: 'cascade' }),
    type: text('type').$type<IssueEventType>().notNull(),
    fromStatus: text('from_status').$type<IssueStatus>(),
    toStatus: text('to_status').$type<IssueStatus>(),
    actorType: text('actor_type').$type<ActorType>().notNull(),
    actorId: text('actor_id'),
    note: text('note'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestampColumn('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('issue_event_issue_idx').on(t.issueId, t.id),
    oneOf('issue_event_type_valid', t.type, ISSUE_EVENT_TYPES),
    oneOf('issue_event_actor_valid', t.actorType, ACTOR_TYPES),
  ],
);

export type IssueEventRow = typeof issueEvent.$inferSelect;

/**
 * Transactional outbox. Written in the same transaction as the change it describes;
 * the worker copies pending rows to the main DB and marks them published.
 */
export const outbox = pgTable(
  'outbox',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    topic: text('topic').notNull(),
    aggregateId: text('aggregate_id').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    createdAt: timestampColumn('created_at').notNull().defaultNow(),
    publishedAt: timestampColumn('published_at'),
  },
  (t) => [
    index('outbox_pending_idx')
      .on(t.id)
      .where(sql`${t.publishedAt} is null`),
    index('outbox_published_idx')
      .on(t.publishedAt)
      .where(sql`${t.publishedAt} is not null`),
  ],
);

/**
 * Append-only. Never updated or deleted, and not tied to the record it describes by a
 * foreign key: the entry must outlive an issue that was transferred away.
 */
export const auditLog = pgTable(
  'audit_log',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    action: text('action').$type<AuditAction>().notNull(),
    actorId: text('actor_id').notNull(),
    targetType: text('target_type').$type<AuditTargetType>().notNull(),
    targetId: text('target_id').notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestampColumn('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('audit_log_target_idx').on(t.targetType, t.targetId, t.id),
    index('audit_log_actor_idx').on(t.actorId, t.id),
    oneOf('audit_log_action_valid', t.action, AUDIT_ACTIONS),
    oneOf('audit_log_target_valid', t.targetType, AUDIT_TARGET_TYPES),
  ],
);

export type AuditLogRow = typeof auditLog.$inferSelect;

/** The weekly digest. Written again when the same week is computed again. */
export const digest = pgTable(
  'digest',
  {
    /** First of the seven days, in Asia/Beirut. */
    weekStart: date('week_start').primaryKey(),
    figures: jsonb('figures').$type<DigestFigures>().notNull(),
    ...localizedColumns('summary', 'summary'),
    /** Written by the AI only: empty when the backend wrote the summary itself. */
    ...localizedColumns('headline', 'headline'),
    highlights: jsonb('highlights').$type<DigestHighlight[]>().notNull().default([]),
    /** The accounts that were sent this digest: a later run emails only the others. */
    emailedTo: text('emailed_to').array().notNull().default([]),
    /** Set once every manager was emailed. From then on a run of the week emails nobody. */
    emailedAt: timestampColumn('emailed_at'),
    createdAt: timestampColumn('created_at').notNull().defaultNow(),
  },
  (t) => [
    anyLanguage('digest_summary_present', {
      en: t.summaryEn,
      ar: t.summaryAr,
      fr: t.summaryFr,
      i18n: t.summaryI18n,
    }),
  ],
);
