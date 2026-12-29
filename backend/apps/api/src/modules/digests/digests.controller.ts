import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  digestListQuerySchema,
  digestListSchema,
  type DigestList,
  type DigestListQuery,
} from '@nit/shared';
import type { StaffPrincipal } from '../../common/auth/access-token.service.js';
import { CurrentStaff } from '../../common/auth/current-staff.decorator.js';
import { ApiDoc } from '../../common/docs/api-doc.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { DigestsService } from './digests.service.js';

@ApiTags('staff: digests')
@Controller('staff')
export class DigestsController {
  constructor(@Inject(DigestsService) private readonly digests: DigestsService) {}

  @Get('digests')
  @ApiDoc({
    summary: 'The weekly digests of the municipality',
    description:
      'One digest per week, newest first: the figures of seven days (Monday to Sunday in Asia/Beirut when the weekly job made it) and a few sentences about them. The worker computes one every Monday at 08:00 and emails it to the managers.',
    whenToUse: 'On the dashboard home, for "last week in short" and the weeks before it.',
    usedBy: ['staff-dashboard'],
    access: ['municipality_manager', 'viewer'],
    query: digestListQuerySchema,
    response: {
      description: 'The latest digests, newest first. Empty before the first Monday.',
      schema: digestListSchema,
      example: {
        items: [
          {
            weekStart: '2026-12-21',
            figures: {
              period: { from: '2026-12-21', to: '2026-12-27' },
              totals: { reported: 12, resolved: 9, open: 14, overdue: 2 },
              previous: { reported: 8, resolved: 10 },
              medianHoursToResolve: 30.5,
              byCategory: [{ category: 'pothole', reported: 7, resolved: 4 }],
              overdueIssues: [
                {
                  refCode: '7K3Q-9XPA',
                  category: 'pothole',
                  severity: 'high',
                  title: { en: 'Pothole on the main road' },
                  daysOpen: 21,
                },
              ],
              hotspots: [],
              urgentOpen: 3,
              topCategories: ['pothole'],
              oldestOpen: {
                refCode: '7K3Q-9XPA',
                title: { en: 'Pothole on the main road' },
                daysOpen: 21,
              },
            },
            summary: { en: '12 new issues were reported and 9 were resolved.' },
            createdAt: '2026-12-28T06:00:02.000Z',
          },
        ],
      },
    },
    notes: [
      '`figures.totals.overdue` and `overdueIssues`: open for 14 days or more, most urgent first. `urgentOpen`: open with severity `high` or `critical`. `previous` is null when the week before had nothing.',
      '`summary` always has `en`, `ar` and `fr`. Categories and severities are codes: the client words them.',
    ],
  })
  list(
    @CurrentStaff() caller: StaffPrincipal,
    @Query(new ZodValidationPipe(digestListQuerySchema)) query: DigestListQuery,
  ): Promise<DigestList> {
    return this.digests.latest(caller, query.limit);
  }
}
