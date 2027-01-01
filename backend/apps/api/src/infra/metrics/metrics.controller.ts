import { Controller, Get, Header, Inject } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ApiDoc } from '../../common/docs/api-doc.decorator.js';
import { HttpMetrics } from './http-metrics.js';
import { QueueMetrics } from './queue-metrics.js';
import { ReportMetrics } from './report-metrics.js';

@ApiTags('health')
@Controller('metrics')
export class MetricsController {
  constructor(
    @Inject(HttpMetrics) private readonly http: HttpMetrics,
    @Inject(QueueMetrics) private readonly queues: QueueMetrics,
    @Inject(ReportMetrics) private readonly reports: ReportMetrics,
  ) {}

  @Get()
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  @ApiDoc({
    summary: 'Metrics: requests, errors and queue backlog',
    description:
      'Numbers in the Prometheus text format: `http_request_duration_seconds` (count and duration per route and status), `queue_jobs` (jobs waiting, running, delayed and failed per background queue), `reports_given_up` (reports that never became an issue) and the memory and CPU of the process.',
    whenToUse: 'Read every 15 to 60 seconds by a monitoring tool. The apps do not need it.',
    usedBy: ['operations'],
    access: 'operations',
    response: {
      description: 'Plain text (`text/plain`), not JSON.',
      schema: z.string(),
      example: 'queue_jobs{queue="report-processing",state="waiting"} 3',
    },
    notes: [
      'Request numbers are of the API copy that answers, since it started; queue numbers are the same from every copy.',
      'When Redis does not answer, `queue_metrics_up` is 0 and `queue_jobs` is left out.',
      'When the main database does not answer, `reports_given_up` is left out.',
    ],
  })
  async read(): Promise<string> {
    await Promise.all([this.queues.refresh(), this.reports.refresh()]);
    return this.http.registry.metrics();
  }
}
