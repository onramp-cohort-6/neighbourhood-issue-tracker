import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { DEFAULT_JOB_OPTIONS, QUEUES, redisConnection } from '@nit/shared';
import { ENV, type Env } from '../../config/env.js';
import { JobQueue } from './job-queue.js';

/**
 * The queues the API adds jobs to. The API never processes jobs: apps/worker does.
 * Inject `JobQueue` to enqueue; it checks every payload first.
 */
@Global()
@Module({
  imports: [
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
      { name: QUEUES.translation },
      { name: QUEUES.verification },
      { name: QUEUES.media },
      { name: QUEUES.notifications },
    ),
  ],
  providers: [JobQueue],
  exports: [JobQueue],
})
export class QueueModule {}
