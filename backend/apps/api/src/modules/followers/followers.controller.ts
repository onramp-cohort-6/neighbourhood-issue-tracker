import { Body, Controller, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  FOLLOWS_PER_DAY,
  confirmFollowBodySchema,
  followAcceptedSchema,
  followBodySchema,
  followConfirmedSchema,
  issueIdParamsSchema,
  unsubscribeBodySchema,
  unsubscribedSchema,
  type FollowBody,
} from '@nit/shared';
import { CurrentDevice } from '../../common/auth/access.guard.js';
import { ApiDoc } from '../../common/docs/api-doc.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { FollowersService } from './followers.service.js';

@ApiTags('map')
@Controller()
export class FollowersController {
  constructor(@Inject(FollowersService) private readonly followers: FollowersService) {}

  @Post('issues/:issueId/followers')
  @HttpCode(202)
  @ApiDoc({
    summary: 'Follow an issue by email',
    description:
      'Leaves an email address on an open issue. The address gets an email, in the chosen language, each time staff move the issue on (acknowledged, in progress, resolved, closed). Every email has a link that ends the follow. Where `confirmationNeeded` is true, the address first gets one email with a confirmation link, and no update before that link is opened.',
    whenToUse:
      'The "Email me about this" form on the page of an open issue, or of a report in "My reports" once it has an `issueId`.',
    usedBy: ['resident-app'],
    access: 'device',
    params: issueIdParamsSchema,
    body: followBodySchema,
    response: {
      status: 202,
      description:
        'Accepted. The same answer whether or not the address already followed or confirmed.',
      schema: followAcceptedSchema,
      example: { accepted: true, confirmationNeeded: true },
    },
    errors: [
      { code: 'NOT_FOUND', when: 'No such issue, or it is not public, or it is closed.' },
      {
        code: 'RATE_LIMITED',
        when: `More than ${FOLLOWS_PER_DAY} follow requests from one device in 24 hours. \`Retry-After\` says when to ask again.`,
      },
    ],
    notes: [
      'The address is deleted when the issue is closed. No route ever returns it.',
      'When `confirmationNeeded` is true, tell the reader to open the link in the email. An address that does not confirm within 7 days is deleted. Asking again sends the email again, at most 3 a day to one address.',
    ],
  })
  async follow(
    @CurrentDevice() deviceId: string,
    @Param(new ZodValidationPipe(issueIdParamsSchema)) params: { issueId: string },
    @Body(new ZodValidationPipe(followBodySchema)) body: FollowBody,
  ): Promise<{ accepted: true; confirmationNeeded: boolean }> {
    const confirmationNeeded = await this.followers.follow(deviceId, params.issueId, body);
    return { accepted: true, confirmationNeeded };
  }

  @Post('followers/confirm')
  @HttpCode(200)
  @ApiDoc({
    summary: 'Confirm a follow (link of the confirmation email)',
    description:
      'Confirms the one follow a confirmation link belongs to: from now on its address gets the updates of the issue. A token that was already used, or never existed, gets the same answer.',
    whenToUse:
      'On the page the confirmation link of an email opens: read `token` from the address, send it here, then tell the reader that updates about the report will come by email.',
    usedBy: ['resident-app'],
    access: 'public',
    body: confirmFollowBodySchema,
    response: {
      description: 'Confirmed, or there was nothing to confirm.',
      schema: followConfirmedSchema,
      example: { confirmed: true },
    },
  })
  async confirm(
    @Body(new ZodValidationPipe(confirmFollowBodySchema)) body: { token: string },
  ): Promise<{ confirmed: true }> {
    await this.followers.confirm(body.token);
    return { confirmed: true };
  }

  @Post('followers/unsubscribe')
  @HttpCode(200)
  @ApiDoc({
    summary: 'Stop following (unsubscribe link)',
    description:
      'Ends the one follow an unsubscribe link belongs to and deletes its email address. Other issues the same address follows are not touched. A token that was already used, or never existed, gets the same answer.',
    whenToUse:
      'On the page the unsubscribe link of an email opens: read `token` from the address, send it here, then tell the reader no more emails will come about this report.',
    usedBy: ['resident-app'],
    access: 'public',
    body: unsubscribeBodySchema,
    response: {
      description: 'Done, or there was nothing to do.',
      schema: unsubscribedSchema,
      example: { unsubscribed: true },
    },
  })
  async unsubscribe(
    @Body(new ZodValidationPipe(unsubscribeBodySchema)) body: { token: string },
  ): Promise<{ unsubscribed: true }> {
    await this.followers.unsubscribe(body.token);
    return { unsubscribed: true };
  }
}
