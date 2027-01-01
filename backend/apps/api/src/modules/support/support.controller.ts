import { Controller, Delete, HttpCode, Inject, Ip, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  DAILY_SUPPORT_LIMIT,
  issueIdParamsSchema,
  supportRemovedSchema,
  supportResponseSchema,
  type SupportRemoved,
  type SupportResponse,
} from '@nit/shared';
import { CurrentDevice } from '../../common/auth/access.guard.js';
import { ApiDoc } from '../../common/docs/api-doc.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { SupportService } from './support.service.js';

@ApiTags('map')
@Controller('issues')
export class SupportController {
  constructor(@Inject(SupportService) private readonly supportService: SupportService) {}

  @Post(':issueId/support')
  @HttpCode(200)
  @ApiDoc({
    summary: 'Support an issue (+1)',
    description:
      "Adds this device's support to an open issue, raising its `upvoteCount`. Each device counts once per issue; a device that reported the issue already counts. Calling again changes nothing and answers `added: false`.",
    whenToUse:
      'The "+1" or "me too" button on an issue in the resident app, instead of sending a second report of the same problem.',
    usedBy: ['resident-app'],
    access: 'device',
    params: issueIdParamsSchema,
    response: {
      description: "The issue's new count.",
      schema: supportResponseSchema,
      example: { issueId: 'iss_01jf3k8q2m7x9v4t6r1p0s5n8b', upvoteCount: 5, added: true },
    },
    errors: [
      { code: 'NOT_FOUND', when: 'No such issue, or it was rejected or is a duplicate.' },
      {
        code: 'INVALID_TRANSITION',
        when: "The issue is closed (resolved or can't fix): `reason: ISSUE_CLOSED`.",
      },
      {
        code: 'RATE_LIMITED',
        when: `The device has supported ${DAILY_SUPPORT_LIMIT} issues today, or too many devices at its network address have supported this issue today. \`details.resetsAt\` and \`Retry-After\` say when to try again.`,
      },
    ],
    notes: [
      'Does not count towards the 10 reports a day.',
      'Only a support that was added counts towards the daily limit; taking one back is never limited.',
      'The map and the public issue page show the new count within seconds.',
    ],
  })
  support(
    @CurrentDevice() deviceId: string,
    @Param(new ZodValidationPipe(issueIdParamsSchema)) params: { issueId: string },
    @Ip() address: string,
  ): Promise<SupportResponse> {
    return this.supportService.support(deviceId, params.issueId, address);
  }

  @Delete(':issueId/support')
  @ApiDoc({
    summary: 'Take support back',
    description:
      "Removes this device's support from an open issue, lowering its `upvoteCount`. Calling again changes nothing and answers `removed: false`.",
    whenToUse: 'When the resident taps the "+1" button again on an issue they supported.',
    usedBy: ['resident-app'],
    access: 'device',
    params: issueIdParamsSchema,
    response: {
      description: "The issue's new count.",
      schema: supportRemovedSchema,
      example: { issueId: 'iss_01jf3k8q2m7x9v4t6r1p0s5n8b', upvoteCount: 4, removed: true },
    },
    errors: [
      { code: 'NOT_FOUND', when: 'No such issue, or it was rejected or is a duplicate.' },
      {
        code: 'INVALID_TRANSITION',
        when: "The issue is closed (resolved or can't fix): `reason: ISSUE_CLOSED`.",
      },
    ],
    notes: [
      'A device that reported the issue cannot take that back: a report is not a support, so the answer is `removed: false`.',
    ],
  })
  withdraw(
    @CurrentDevice() deviceId: string,
    @Param(new ZodValidationPipe(issueIdParamsSchema)) params: { issueId: string },
  ): Promise<SupportRemoved> {
    return this.supportService.withdraw(deviceId, params.issueId);
  }
}
