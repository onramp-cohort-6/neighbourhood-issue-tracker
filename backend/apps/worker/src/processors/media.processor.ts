import { InjectQueue, Processor } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import { QUEUES, photoDeduplication, type JobPayload } from '@nit/shared';
import type { Queue } from 'bullmq';
import { JobProcessor } from '../jobs/job-processor.js';
import { PhotoProcessingService, type PhotoOutcome } from '../media/photo-processing.service.js';

/**
 * Resizes photos and makes their thumbnails (see PhotoProcessingService). One job per
 * photo; the daily `{ sweep: true }` job queues every photo that has no thumbnail yet.
 * Two at a time: a large photo takes a lot of memory while it is unpacked.
 */
@Processor(QUEUES.media, { concurrency: 2 })
export class MediaProcessor extends JobProcessor<typeof QUEUES.media> {
  constructor(
    @Inject(PhotoProcessingService) private readonly photos: PhotoProcessingService,
    @InjectQueue(QUEUES.media) private readonly queue: Queue,
  ) {
    super(QUEUES.media);
  }

  protected async handle(
    payload: JobPayload<typeof QUEUES.media>,
  ): Promise<{ outcome: PhotoOutcome } | { queued: number }> {
    if ('path' in payload) return { outcome: await this.photos.process(payload.path) };

    let queued = 0;
    for await (const paths of this.photos.findUnprocessed()) {
      await this.queue.addBulk(
        paths.map((path) => ({
          name: 'photo',
          data: { path },
          opts: { deduplication: photoDeduplication(path) },
        })),
      );
      queued += paths.length;
    }
    return { queued };
  }
}
