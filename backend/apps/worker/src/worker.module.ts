import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { DEFAULT_JOB_OPTIONS, QUEUES, redisConnection } from '@nit/shared';
import { CIVIC_AI, FakeCivicAI } from './ai/fake-civic-ai.js';
import { ENV, type Env } from './config/env.js';
import { InfraModule } from './infra/infra.module.js';
import { SchedulesService } from './jobs/schedules.service.js';
import { CleanupProcessor } from './processors/cleanup.processor.js';
import { IndexSyncProcessor } from './processors/index-sync.processor.js';
import { ReportProcessingProcessor } from './processors/report-processing.processor.js';
import { ReportPipeline } from './reports/report-pipeline.js';

/**
 * Background work: one processor per queue under `processors/`, each a thin wrapper
 * around a service that holds the logic. The API accepts a report and answers at
 * once; everything slow (AI, routing, index sync, cleanup) happens here.
 */
@Module({
  imports: [
    InfraModule,
    BullModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({
        connection: redisConnection(env.REDIS_URL),
        defaultJobOptions: DEFAULT_JOB_OPTIONS,
      }),
    }),
    BullModule.registerQueue(
      { name: QUEUES.reportProcessing },
      { name: QUEUES.indexSync },
      { name: QUEUES.cleanup },
    ),
  ],
  providers: [
    { provide: CIVIC_AI, useClass: FakeCivicAI },
    ReportPipeline,
    ReportProcessingProcessor,
    IndexSyncProcessor,
    CleanupProcessor,
    SchedulesService,
  ],
})
export class WorkerModule {}
