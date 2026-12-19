import { Controller, Get, Inject, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { ApiDoc } from '../../common/docs/api-doc.decorator.js';
import { HealthService, type Readiness } from './health.service.js';

const liveSchema = z.object({ status: z.literal('ok') });

const dependency = z.enum(['up', 'down']);
const readySchema = z.object({
  status: z.enum(['ok', 'degraded']).describe('`ok` only when every check is `up`.'),
  checks: z.object({
    mainDb: dependency.describe('The main PostgreSQL database.'),
    redis: dependency.describe('Redis (queues, rate limits, cache).'),
    storage: dependency.describe('The photo bucket (uploads and photo links).'),
  }),
});

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(@Inject(HealthService) private readonly health: HealthService) {}

  @Get()
  @ApiDoc({
    summary: 'Liveness: is the API process running?',
    description: 'Answers immediately without touching the database or Redis.',
    whenToUse: 'For uptime monitors and container liveness probes. The apps do not need it.',
    usedBy: ['operations'],
    access: 'public',
    response: {
      description: 'The process is up.',
      schema: liveSchema,
      example: { status: 'ok' },
    },
  })
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  @Get('ready')
  @ApiDoc({
    summary: 'Readiness: can the API serve requests?',
    description: 'Checks that the main database, Redis and the photo bucket are reachable.',
    whenToUse:
      'For load balancers and deployment checks, to decide whether to send traffic to this instance.',
    usedBy: ['operations'],
    access: 'public',
    response: {
      description: 'Every dependency is reachable.',
      schema: readySchema,
      example: { status: 'ok', checks: { mainDb: 'up', redis: 'up', storage: 'up' } },
    },
    errors: [
      {
        code: 'SERVICE_UNAVAILABLE',
        when: 'A dependency is down. The body keeps the success shape with `status: "degraded"` (not the usual error format), so a monitor can see which check failed.',
      },
    ],
  })
  async ready(@Res({ passthrough: true }) response: Response): Promise<Readiness> {
    const readiness = await this.health.readiness();
    if (readiness.status !== 'ok') response.status(503);
    return readiness;
  }
}
