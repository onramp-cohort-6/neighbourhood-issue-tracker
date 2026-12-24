import { z } from 'zod';
import { REF_CODE_PATTERN, idSchema } from './ids.js';
import { latLngSchema } from './geo.js';
import { DUPLICATE_RADIUS_METERS, ISSUE_CATEGORIES, ISSUE_SEVERITIES } from './issue.js';
import { ISSUE_STATUSES } from './issue-status.js';
import { localizedTextSchema } from './locale.js';

/**
 * PUBLIC MAP AND PLATFORM OVERVIEW
 *
 * Both read the issue index in the main database, a copy of every municipality's
 * issues kept in sync by the worker. So they cover all municipalities in one query
 * and never open a municipality database.
 */
export const MAP_MAX_ITEMS = 500;

/** Statuses shown on the public map. Rejected and merged reports are never public. */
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
    status: z
      .string()
      .optional()
      .transform((value) => (value ? value.split(',').map((part) => part.trim()) : undefined))
      .pipe(z.array(z.enum(PUBLIC_STATUSES)).min(1).optional())
      .meta({ description: 'Comma-separated. Default: every public status.' }),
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

/** One public issue: what the map shows, plus how it moved and the photos of the fix. */
export const publicIssueSchema = mapIssueSchema.extend({
  resolvedAt: z.iso.datetime().nullable(),
  timeline: z
    .array(z.object({ status: z.enum(ISSUE_STATUSES), at: z.iso.datetime() }))
    .describe('Every status the issue reached, oldest first. No names, notes or staff.'),
  resolutionPhotos: z
    .array(z.object({ url: z.string(), thumbnailUrl: z.string(), contentType: z.string() }))
    .describe('Photos staff took of the fix, as links that expire after one hour.'),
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
  open: z.number().int(),
  needsReview: z.number().int(),
  resolvedLast30Days: z.number().int(),
  oldestOpenAt: z.iso.datetime().nullable(),
});
export type MunicipalityOverview = z.infer<typeof municipalityOverviewSchema>;

export const platformOverviewSchema = z.object({
  municipalities: z.array(municipalityOverviewSchema),
  unassignedReports: z.number().int().describe('Reports no municipality covers.'),
  indexLagSeconds: z
    .number()
    .nullable()
    .describe('Age of the oldest change not yet copied to the index. Null when none is waiting.'),
});
export type PlatformOverview = z.infer<typeof platformOverviewSchema>;
