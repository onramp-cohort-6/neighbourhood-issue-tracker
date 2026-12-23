import { Controller, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { issueIdParamsSchema, supportResponseSchema, type SupportResponse } from '@nit/shared';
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
    ],
    notes: [
      'Does not count towards the 10 reports a day.',
      'The map and the public issue page show the new count within seconds.',
    ],
  })
  support(
    @CurrentDevice() deviceId: string,
    @Param(new ZodValidationPipe(issueIdParamsSchema)) params: { issueId: string },
  ): Promise<SupportResponse> {
    return this.supportService.support(deviceId, params.issueId);
  }
}
