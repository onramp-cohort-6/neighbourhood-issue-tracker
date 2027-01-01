import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { Mailer, createMailer } from '@nit/mail';
import { DEFAULT_JOB_OPTIONS, QUEUES, redisConnection } from '@nit/shared';
import { AiModule } from './ai/ai.module.js';
import { ENV, type Env } from './config/env.js';
import { InfraModule } from './infra/infra.module.js';
import { SchedulesService } from './jobs/schedules.service.js';
import { OrphanPhotosService } from './media/orphan-photos.service.js';
import { PhotoBucket } from './media/photo-bucket.service.js';
import { PhotoProcessingService } from './media/photo-processing.service.js';
import { CleanupProcessor } from './processors/cleanup.processor.js';
import { DigestProcessor } from './processors/digest.processor.js';
import { IndexSyncProcessor } from './processors/index-sync.processor.js';
import { MediaProcessor } from './processors/media.processor.js';
import { NotificationsProcessor } from './processors/notifications.processor.js';
import { PriorityProcessor } from './processors/priority.processor.js';
import { ResolutionCheckProcessor } from './processors/resolution-check.processor.js';
import { ResolutionCheckService } from './resolution/resolution-check.service.js';
import { ReportProcessingProcessor } from './processors/report-processing.processor.js';
import { MunicipalitiesRepository } from './municipalities/municipalities.repository.js';
import { TranslationProcessor } from './processors/translation.processor.js';
import { ReanalysisService } from './reports/reanalysis.service.js';
import { ReportPipeline } from './reports/report-pipeline.js';
import { TranslationService } from './translation/translation.service.js';

/**
 * Background work: one processor per queue under `processors/`, each a thin wrapper
 * around a service that holds the logic. The API accepts a report and answers at
 * once; everything slow (AI, routing, index sync, cleanup) happens here.
 */
@Module({
  imports: [
    InfraModule,
    AiModule,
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
      { name: QUEUES.translation },
      { name: QUEUES.sla },
      { name: QUEUES.verification },
      { name: QUEUES.media },
      { name: QUEUES.notifications },
      { name: QUEUES.digest },
    ),
  ],
  providers: [
    ReportPipeline,
    ReanalysisService,
    TranslationService,
    TranslationProcessor,
    ReportProcessingProcessor,
    IndexSyncProcessor,
    PhotoBucket,
    PhotoProcessingService,
    MediaProcessor,
    OrphanPhotosService,
    CleanupProcessor,
    PriorityProcessor,
    ResolutionCheckProcessor,
    ResolutionCheckService,
    SchedulesService,
    MunicipalitiesRepository,
    // SMTP when SMTP_HOST is set, otherwise the log (packages/mail).
    { provide: Mailer, inject: [ENV], useFactory: (env: Env): Mailer => createMailer(env) },
    NotificationsProcessor,
    DigestProcessor,
  ],
})
export class WorkerModule {}
