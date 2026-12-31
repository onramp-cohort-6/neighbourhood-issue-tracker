import { z } from 'zod';
import { REF_CODE_PATTERN, idSchema } from './ids.js';
import { latLngSchema } from './geo.js';
import { DUPLICATE_RADIUS_METERS, ISSUE_CATEGORIES, ISSUE_SEVERITIES } from './issue.js';
import { ISSUE_STATUSES } from './issue-status.js';
import { localizedTextSchema } from './locale.js';
import { csvOf, pageQueryShape, pageSchema, searchQuery } from './pagination.js';
import { stillThereSchema } from './still-there.js';

/**
 * PUBLIC MAP AND PLATFORM OVERVIEW
 *
 * Both read the issue index in the main database, a copy of every municipality's
 * issues kept in sync by the worker. So they cover all municipalities in one query
 * and never open a municipality database.
 */
export const MAP_MAX_ITEMS = 500;

/**
 * Statuses shown on the public map. Rejected and merged reports are never public, and an
 * issue in one of these is not either while it is held back (`IS_PUBLIC_ISSUE` in @nit/db).
 */
export const PUBLIC_STATUSES = ['reported', 'acknowledged', 'in_progress', 'resolved'] as const;

export const mapQuerySchema = z
  .object({
    bbox: z
      .string()
      .transform((value, ctx) => {
        const parts = value.split(',').map(Number);
        const [minLng, minLat, maxLng, maxLat] = parts;
        const valid =
          parts.length === 4 &&
          parts.every(Number.isFinite) &&
          minLng! >= -180 &&
          maxLng! <= 180 &&
          minLat! >= -90 &&
          maxLat! <= 90 &&
          minLng! < maxLng! &&
          minLat! < maxLat!;
        if (!valid) {
          ctx.addIssue({
            code: 'custom',
            message: 'bbox must be minLng,minLat,maxLng,maxLat',
            params: { code: 'INVALID_FORMAT', format: 'bbox' },
          });
          return z.NEVER;
        }
        return { minLng: minLng!, minLat: minLat!, maxLng: maxLng!, maxLat: maxLat! };
      })
      .meta({
        description: 'Visible area: `minLng,minLat,maxLng,maxLat`.',
        example: '35.60,33.96,35.66,34.00',
      }),
    status: csvOf(z.enum(PUBLIC_STATUSES)).meta({
      description: 'Comma-separated. Default: every public status.',
    }),
  })
  .strict();
export type MapQuery = z.output<typeof mapQuerySchema>;

export const mapIssueSchema = z.object({
  id: idSchema('issue'),
  municipalityId: z.string(),
  refCode: z.string().regex(REF_CODE_PATTERN),
  status: z.enum(ISSUE_STATUSES),
  category: z.enum(ISSUE_CATEGORIES),
  severity: z.enum(ISSUE_SEVERITIES),
  title: localizedTextSchema,
  location: z.object({ lat: z.number(), lng: z.number() }),
  upvoteCount: z.number().int(),
  reportedAt: z.iso.datetime(),
});
export type MapIssue = z.infer<typeof mapIssueSchema>;

export const PUBLIC_ISSUE_SORTS = ['newest', 'most_upvoted', 'severity'] as const;
export type PublicIssueSort = (typeof PUBLIC_ISSUE_SORTS)[number];

export const PUBLIC_ISSUE_IDS_MAX = 100;

export const publicIssueListQuerySchema = z
  .object({
    municipalityId: z.string().min(1).optional().describe('Only this municipality.'),
    areaId: idSchema('area')
      .optional()
      .describe(
        'Only issues inside this area of the municipality, from `GET /v1/municipalities/{municipalityId}/areas`. Needs `municipalityId`.',
      ),
    status: csvOf(z.enum(PUBLIC_STATUSES)).meta({
      description: 'Comma-separated. Default: every public status.',
      example: 'reported,acknowledged',
    }),
    category: csvOf(z.enum(ISSUE_CATEGORIES)).meta({ description: 'Comma-separated categories.' }),
    severity: csvOf(z.enum(ISSUE_SEVERITIES)).meta({ description: 'Comma-separated severities.' }),
    ids: csvOf(idSchema('issue'), PUBLIC_ISSUE_IDS_MAX).meta({
      description: `Only these issues, comma-separated, at most ${PUBLIC_ISSUE_IDS_MAX}. For a "supported by me" page: the app remembers what it supported, the server cannot tell.`,
    }),
    search: searchQuery,
    sort: z.enum(PUBLIC_ISSUE_SORTS).default('newest').meta({
      description: '`severity` puts critical issues first; `most_upvoted` the most supported.',
    }),
    ...pageQueryShape,
  })
  .strict()
  .refine((query) => query.areaId === undefined || query.municipalityId !== undefined, {
    path: ['areaId'],
    message: 'An area is asked for together with its municipalityId',
    params: { code: 'REQUIRED' },
  });
export type PublicIssueListQuery = z.output<typeof publicIssueListQuerySchema>;
export const publicIssuePageSchema = pageSchema(mapIssueSchema);

export const issueStatsQuerySchema = z
  .object({ municipalityId: z.string().min(1).optional().describe('Default: all together.') })
  .strict();

const publicStatusCounts = z
  .object({
    reported: z.number().int(),
    acknowledged: z.number().int(),
    in_progress: z.number().int(),
    resolved: z.number().int(),
  })
  .describe('Issues in each public status now.');

/** How many days of `trend` the statistics carry. */
export const STATS_TREND_DAYS = 30;

export const issueStatsSchema = z.object({
  total: z.number().int().describe('Every public issue: the sum of `byStatus`.'),
  byStatus: publicStatusCounts,
  upvotes: z.number().int().describe('The `upvoteCount` of all of them together.'),
  byCategory: z
    .array(z.object({ category: z.enum(ISSUE_CATEGORIES), count: z.number().int() }))
    .describe('Public issues per category, the largest first. Categories with none are left out.'),
  trend: z
    .array(
      z.object({
        date: z.string().describe('A day in Lebanon, `YYYY-MM-DD`.'),
        reported: z.number().int().describe('Public issues reported that day.'),
        resolved: z.number().int().describe('Issues resolved that day.'),
      }),
    )
    .describe(`The last ${STATS_TREND_DAYS} days, oldest first, today last. Every day is present.`),
});
export type IssueStats = z.infer<typeof issueStatsSchema>;

/** One public issue: what the map shows, plus how it moved and the photos of the fix. */
export const publicIssueSchema = mapIssueSchema.extend({
  resolvedAt: z.iso.datetime().nullable(),
  areaId: idSchema('area')
    .nullable()
    .describe(
      'The area of the municipality the issue is in: the smallest one whose outline covers it. Null when none does. Names are in `GET /v1/municipalities/{municipalityId}/areas`.',
    ),
  timeline: z
    .array(z.object({ status: z.enum(ISSUE_STATUSES), at: z.iso.datetime() }))
    .describe('Every status the issue reached, oldest first. No names, notes or staff.'),
  resolutionPhotos: z
    .array(z.object({ url: z.string(), thumbnailUrl: z.string(), contentType: z.string() }))
    .describe('Photos staff took of the fix, as links that expire after one hour.'),
  stillThere: stillThereSchema,
});
export type PublicIssue = z.infer<typeof publicIssueSchema>;
export const supportResponseSchema = z.object({
  issueId: idSchema('issue'),
  upvoteCount: z.number().int(),
  added: z
    .boolean()
    .describe('False when this device had already supported (or reported) the issue.'),
});
export type SupportResponse = z.infer<typeof supportResponseSchema>;

export const supportRemovedSchema = z.object({
  issueId: idSchema('issue'),
  upvoteCount: z.number().int(),
  removed: z.boolean().describe('False when this device had not supported the issue.'),
});
export type SupportRemoved = z.infer<typeof supportRemovedSchema>;

export const NEARBY_MAX_ITEMS = 10;

export const nearbyQuerySchema = latLngSchema
  .extend({
    category: z
      .enum(ISSUE_CATEGORIES)
      .optional()
      .describe('Only this category. Leave out to see every open issue nearby.'),
  })
  .strict();
export type NearbyQuery = z.output<typeof nearbyQuerySchema>;

export const nearbyIssueSchema = mapIssueSchema.extend({
  distanceMeters: z.number().int().describe('From the point asked about, rounded.'),
});
export type NearbyIssue = z.infer<typeof nearbyIssueSchema>;

export const nearbyResponseSchema = z.object({
  items: z
    .array(nearbyIssueSchema)
    .describe(
      `Open issues within ${DUPLICATE_RADIUS_METERS} m, nearest first, at most ${NEARBY_MAX_ITEMS}.`,
    ),
});

export const mapResponseSchema = z.object({
  items: z.array(mapIssueSchema).describe(`Newest first, at most ${MAP_MAX_ITEMS}.`),
  truncated: z.boolean().describe('True when more issues are in the area: zoom in to see them.'),
});

export const municipalityOverviewSchema = z.object({
  municipalityId: z.string(),
  total: z.number().int().describe('Every public issue: the sum of `byStatus`.'),
  byStatus: publicStatusCounts,
  open: z.number().int(),
  urgent: z.number().int().describe('Open issues of high or critical severity.'),
  needsReview: z.number().int(),
  resolvedLast30Days: z.number().int(),
  oldestOpenAt: z.iso.datetime().nullable(),
});
export type MunicipalityOverview = z.infer<typeof municipalityOverviewSchema>;

export const platformOverviewSchema = z.object({
  municipalities: z.array(municipalityOverviewSchema),
  unassignedReports: z.number().int().describe('Reports no municipality covers.'),
  givenUpReports: z
    .number()
    .int()
    .describe(
      'Reports that never became an issue: the worker failed on them until it gave up. Above 0, someone must look at them.',
    ),
  indexLagSeconds: z
    .number()
    .nullable()
    .describe('Age of the oldest change not yet copied to the index. Null when none is waiting.'),
});
export type PlatformOverview = z.infer<typeof platformOverviewSchema>;
