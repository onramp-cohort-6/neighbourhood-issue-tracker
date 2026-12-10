import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { loadRootEnv } from '@nit/db';
import { QUEUES } from '@nit/shared';
import { parseEnv, redisConnection } from './config/env.js';
import { ReportProcessingProcessor } from './processors/report-processing.processor.js';

/**
 * Background work: one processor per queue under `processors/`. The API accepts a
 * report and answers at once; everything slow (AI, media, email) happens here.
 */
@Module({
  imports: [
    BullModule.forRootAsync({
      useFactory: () => {
        loadRootEnv();
        const env = parseEnv();
        return {
          connection: redisConnection(env.REDIS_URL),
          defaultJobOptions: {
            attempts: 3,
            backoff: { type: 'exponential', delay: 5_000 },
            removeOnComplete: { age: 24 * 3600, count: 1_000 },
            // Failed jobs stay for review: this is the dead-letter queue.
            removeOnFail: false,
          },
        };
      },
    }),
    BullModule.registerQueue({ name: QUEUES.reportProcessing }),
  ],
  providers: [ReportProcessingProcessor],
})
export class WorkerModule {}
