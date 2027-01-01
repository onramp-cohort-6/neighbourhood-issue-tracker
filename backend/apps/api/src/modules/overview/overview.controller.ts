import { Controller, Get, Header, Inject, Param, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  MAP_MAX_ITEMS,
  DUPLICATE_RADIUS_METERS,
  issueIdParamsSchema,
  issueStatsQuerySchema,
  issueStatsSchema,
  publicIssueListQuerySchema,
  publicIssuePageSchema,
  mapQuerySchema,
  nearbyQuerySchema,
  nearbyResponseSchema,
  mapResponseSchema,
  platformOverviewSchema,
  publicIssueSchema,
  type IssueStats,
  type MapIssue,
  type MapQuery,
  type NearbyIssue,
  type NearbyQuery,
  type Page,
  type PlatformOverview,
  type PublicIssue,
  type PublicIssueListQuery,
} from '@nit/shared';
import { ApiDoc } from '../../common/docs/api-doc.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { OverviewService } from './overview.service.js';

const INDEX_NOTE =
  'Read from the issue index, which follows staff changes within seconds (the worker copies them).';

@Controller()
export class OverviewController {
  constructor(@Inject(OverviewService) private readonly overviewService: OverviewService) {}

  @Get('map/issues')
  @ApiTags('map')
  @Header('Cache-Control', 'public, max-age=30')
  @ApiDoc({
    summary: 'Issues on the map',
    description:
      'Public issues inside the visible area, across every municipality. Rejected and duplicate reports are never shown, nor one that nobody has checked yet.',
    whenToUse: 'The public map, on load and after each pan or zoom (debounce it).',
    usedBy: ['resident-app', 'staff-dashboard'],
    access: 'public',
    query: mapQuerySchema,
    response: {
      description: `At most ${MAP_MAX_ITEMS} issues, newest first.`,
      schema: mapResponseSchema,
      example: {
        items: [
          {
            id: 'iss_01jf3k8q2m7x9v4t6r1p0s5n8b',
            municipalityId: 'mun_demo',
            refCode: '7K3Q-9XPA',
            status: 'in_progress',
            category: 'streetlight',
            severity: 'medium',
            title: { en: 'Streetlight out', ar: 'عمود إنارة معطل' },
            location: { lat: 33.981, lng: 35.632 },
            upvoteCount: 2,
            reportedAt: '2026-12-10T08:15:00.000Z',
          },
        ],
        truncated: false,
      },
    },
    notes: [
      INDEX_NOTE,
      'Cached by browsers and proxies for 30 seconds.',
      'No resident data is shown: no description, photos or device.',
    ],
  })
  map(
    @Query(new ZodValidationPipe(mapQuerySchema)) query: MapQuery,
  ): Promise<{ items: MapIssue[]; truncated: boolean }> {
    return this.overviewService.map(query);
  }

  @Get('issues')
  @ApiTags('map')
  @Header('Cache-Control', 'public, max-age=30')
  @ApiDoc({
    summary: 'Browse public issues',
    description:
      'Public issues page by page, with search, filters and sorting, for one municipality or all of them. Rejected and duplicate reports are never shown, nor one that nobody has checked yet.',
    whenToUse:
      'The issue list and cards in the resident app, its "supported" page (`ids`), and the urgent list of the platform admin (`severity=high,critical&status=reported,acknowledged,in_progress`). For the map use `GET /v1/map/issues`.',
    usedBy: ['resident-app', 'admin-dashboard'],
    access: 'public',
    query: publicIssueListQuerySchema,
    response: {
      description: 'One page of issues.',
      schema: publicIssuePageSchema,
      example: {
        items: [
          {
            id: 'iss_01jf3k8q2m7x9v4t6r1p0s5n8b',
            municipalityId: 'mun_demo',
            refCode: '7K3Q-9XPA',
            status: 'in_progress',
            category: 'streetlight',
            severity: 'medium',
            title: { en: 'Streetlight out', ar: 'عمود إنارة معطل' },
            location: { lat: 33.981, lng: 35.632 },
            upvoteCount: 2,
            reportedAt: '2026-12-10T08:15:00.000Z',
          },
        ],
        nextCursor: null,
      },
    },
    notes: [
      INDEX_NOTE,
      'Cached by browsers and proxies for 30 seconds.',
      'Keep the same filters and `sort` while paging; a cursor from another sort is a 400.',
      'No resident data is shown: no description, photos or device.',
    ],
  })
  list(
    @Query(new ZodValidationPipe(publicIssueListQuerySchema)) query: PublicIssueListQuery,
  ): Promise<Page<MapIssue>> {
    return this.overviewService.list(query);
  }

  // Before `issues/:issueId`, which would take "stats" for an ID.
  @Get('issues/stats')
  @ApiTags('map')
  @Header('Cache-Control', 'public, max-age=30')
  @ApiDoc({
    summary: 'How many public issues are there?',
    description:
      'Public issues by status and by category, their upvotes together, and how many were reported and resolved on each of the last 30 days; for one municipality or all of them.',
    whenToUse: 'The numbers and charts of the resident app home and of the dashboards.',
    usedBy: ['resident-app'],
    access: 'public',
    query: issueStatsQuerySchema,
    response: {
      description: 'The counts.',
      schema: issueStatsSchema,
      example: {
        total: 48,
        byStatus: { reported: 10, acknowledged: 6, in_progress: 9, resolved: 23 },
        upvotes: 131,
        byCategory: [
          { category: 'pothole', count: 17 },
          { category: 'streetlight', count: 9 },
        ],
        trend: [{ date: '2026-12-30', reported: 4, resolved: 2 }],
      },
    },
    notes: [INDEX_NOTE, 'An unknown municipality answers zeros.'],
  })
  stats(
    @Query(new ZodValidationPipe(issueStatsQuerySchema)) query: { municipalityId?: string },
  ): Promise<IssueStats> {
    return this.overviewService.stats(query.municipalityId);
  }

  @Get('issues/:issueId')
  @ApiTags('map')
  @Header('Cache-Control', 'public, max-age=30')
  @ApiDoc({
    summary: 'One public issue',
    description:
      'What the map shows for one issue, plus every status it reached and the photos staff took of the fix. Rejected and duplicate issues are not public, nor is one that nobody has checked yet: its analysis failed, the report gave the AI orders, or the AI saw no civic issue in it. Such an issue becomes public when a staff member changes anything on it, or when a later analysis finds a civic issue.',
    whenToUse:
      'When someone taps an issue on the map, or opens a shared link to it. A resident following their own report uses `GET /v1/reports/mine`.',
    usedBy: ['resident-app', 'staff-dashboard'],
    access: 'public',
    params: issueIdParamsSchema,
    response: {
      description: 'The issue.',
      schema: publicIssueSchema,
      example: {
        id: 'iss_01jf3k8q2m7x9v4t6r1p0s5n8b',
        municipalityId: 'mun_demo',
        refCode: '7K3Q-9XPA',
        status: 'resolved',
        category: 'streetlight',
        severity: 'medium',
        title: { en: 'Streetlight out', ar: 'عمود إنارة معطل' },
        location: { lat: 33.981, lng: 35.632 },
        upvoteCount: 2,
        reportedAt: '2026-12-10T08:15:00.000Z',
        resolvedAt: '2026-12-12T14:00:00.000Z',
        areaId: 'are_01jf3k8q2m7x9v4t6r1p0s5n8b',
        timeline: [
          { status: 'reported', at: '2026-12-10T08:15:00.000Z' },
          { status: 'acknowledged', at: '2026-12-11T09:00:00.000Z' },
          { status: 'resolved', at: '2026-12-12T14:00:00.000Z' },
        ],
        resolutionPhotos: [
          {
            url: '/v1/media/resolutions/2026/12/med_01jf3k8q2m7x9v4t6r1p0s5n8d.jpg?exp=1765530000&sig=...',
            thumbnailUrl:
              '/v1/media/resolutions/2026/12/med_01jf3k8q2m7x9v4t6r1p0s5n8d.jpg.thumb.webp?exp=1765530000&sig=...',
            contentType: 'image/jpeg',
          },
        ],
        stillThere: { due: false, yes: 2, no: 0, lastAnswerAt: '2026-12-20T08:15:00.000Z' },
      },
    },
    errors: [
      {
        code: 'NOT_FOUND',
        when: 'No such issue, or it was rejected, is a duplicate, or waits for someone to check it.',
      },
    ],
    notes: [
      INDEX_NOTE,
      'Cached by browsers and proxies for 30 seconds.',
      'No resident data is shown: no description, report photos or device. Staff names and notes are not shown either.',
    ],
  })
  publicIssue(
    @Param(new ZodValidationPipe(issueIdParamsSchema)) params: { issueId: string },
  ): Promise<PublicIssue> {
    return this.overviewService.publicIssue(params.issueId);
  }

  @Get('map/nearby')
  @ApiTags('map')
  @ApiDoc({
    summary: 'Open issues near a point',
    description: `Open public issues within ${DUPLICATE_RADIUS_METERS} m of a point, nearest first, optionally of one category. Read from the issue index.`,
    whenToUse:
      'In the resident app, after the location (and category, if chosen) is known and before the report is sent: if the problem is already there, offer "+1" (`POST /v1/issues/{issueId}/support`) instead of a new report.',
    usedBy: ['resident-app'],
    access: 'public',
    query: nearbyQuerySchema,
    response: {
      description: 'The issues, nearest first.',
      schema: nearbyResponseSchema,
      example: {
        items: [
          {
            id: 'iss_01jf3k8q2m7x9v4t6r1p0s5n8b',
            municipalityId: 'mun_demo',
            refCode: '7K3Q-9XPA',
            status: 'acknowledged',
            category: 'pothole',
            severity: 'high',
            title: { en: 'Deep pothole on the main road' },
            location: { lat: 33.981, lng: 35.632 },
            upvoteCount: 4,
            reportedAt: '2026-12-10T08:15:00.000Z',
            distanceMeters: 38,
          },
        ],
      },
    },
    notes: [
      INDEX_NOTE,
      'Sending a report anyway is fine: the worker also merges a report into an open issue of the same category within this radius.',
    ],
  })
  nearby(
    @Query(new ZodValidationPipe(nearbyQuerySchema)) query: NearbyQuery,
  ): Promise<{ items: NearbyIssue[] }> {
    return this.overviewService.nearby(query);
  }

  @Get('admin/overview')
  @ApiTags('admin')
  @ApiDoc({
    summary: 'Platform overview',
    description:
      'For the platform admin: per municipality, issues by status, open, urgent and needing review, resolved in the last 30 days and the oldest open one; plus reports no municipality covers, reports the worker gave up on, and how far behind the index is.',
    whenToUse: 'The admin dashboard home.',
    usedBy: ['admin-dashboard'],
    access: ['master_admin'],
    response: {
      description: 'The overview.',
      schema: platformOverviewSchema,
      example: {
        municipalities: [
          {
            municipalityId: 'mun_demo',
            total: 21,
            byStatus: { reported: 5, acknowledged: 3, in_progress: 4, resolved: 9 },
            open: 12,
            urgent: 2,
            needsReview: 1,
            resolvedLast30Days: 9,
            oldestOpenAt: '2026-11-02T10:00:00.000Z',
          },
        ],
        unassignedReports: 3,
        givenUpReports: 0,
        indexLagSeconds: null,
      },
    },
    notes: [
      INDEX_NOTE,
      '`indexLagSeconds` above a minute means the worker is down or stuck.',
      '`givenUpReports` above 0 means reports were lost to an outage longer than a day, or to a fault: show it as a warning.',
    ],
  })
  overview(): Promise<PlatformOverview> {
    return this.overviewService.overview();
  }
}
