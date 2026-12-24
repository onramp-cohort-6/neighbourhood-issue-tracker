import { Global, Module } from '@nestjs/common';
import { HttpMetrics } from './http-metrics.js';
import { MetricsController } from './metrics.controller.js';
import { QueueMetrics } from './queue-metrics.js';

/** Numbers for monitoring, read at `GET /v1/metrics`. */
@Global()
@Module({
  controllers: [MetricsController],
  providers: [HttpMetrics, QueueMetrics],
  exports: [HttpMetrics],
})
export class MetricsModule {}
