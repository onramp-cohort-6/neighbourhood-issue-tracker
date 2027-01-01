import { Body, Controller, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  DAILY_STILL_THERE_LIMIT,
  issueIdParamsSchema,
  stillThereBodySchema,
  stillThereResponseSchema,
  type StillThereBody,
  type StillThereResponse,
} from '@nit/shared';
import { CurrentDevice } from '../../common/auth/access.guard.js';
import { ApiDoc } from '../../common/docs/api-doc.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { StillThereService } from './still-there.service.js';

@ApiTags('map')
@Controller('issues')
export class StillThereController {
  constructor(@Inject(StillThereService) private readonly stillThere: StillThereService) {}

  @Post(':issueId/still-there')
  @HttpCode(200)
  @ApiDoc({
    summary: 'Say whether an old issue is still there',
    description:
      'Counts this device\'s answer on an open issue. A "yes" confirms the issue, so it is not due for a check again for 14 days. Three "no" answers since staff last changed the status mark the issue `needsReview` for staff. A device counts once per issue in 7 days: a second answer in that time changes nothing and answers `counted: false`.',
    whenToUse:
      'On the public issue page, when `stillThere.due` is true: show "Is this still there?" with a yes and a no button.',
    usedBy: ['resident-app'],
    access: 'device',
    params: issueIdParamsSchema,
    body: stillThereBodySchema,
    response: {
      description: "The issue's answers now.",
      schema: stillThereResponseSchema,
      example: {
        issueId: 'iss_01jf3k8q2m7x9v4t6r1p0s5n8b',
        counted: true,
        stillThere: { due: false, yes: 3, no: 1, lastAnswerAt: '2026-12-29T08:15:00.000Z' },
      },
    },
    errors: [
      { code: 'NOT_FOUND', when: 'No such issue, or it was rejected or is a duplicate.' },
      {
        code: 'INVALID_TRANSITION',
        when: "The issue is closed (resolved or can't fix): `reason: ISSUE_CLOSED`.",
      },
      {
        code: 'RATE_LIMITED',
        when: `The device has given ${DAILY_STILL_THERE_LIMIT} answers today. \`details.resetsAt\` and \`Retry-After\` say when to try again.`,
      },
    ],
    notes: [
      'An answer is accepted whether or not the issue is due: `due` only says when to ask.',
      'The answer changes nothing the resident sees except these counts; staff decide what to do.',
    ],
  })
  answer(
    @CurrentDevice() deviceId: string,
    @Param(new ZodValidationPipe(issueIdParamsSchema)) params: { issueId: string },
    @Body(new ZodValidationPipe(stillThereBodySchema)) body: StillThereBody,
  ): Promise<StillThereResponse> {
    return this.stillThere.answer(deviceId, params.issueId, body.answer);
  }
}
