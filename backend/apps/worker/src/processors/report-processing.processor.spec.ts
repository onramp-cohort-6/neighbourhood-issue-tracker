import { Logger } from '@nestjs/common';
import { FOLLOWER_EMAIL_JOB_OPTIONS, QUEUES } from '@nit/shared';
import type { Job, Queue } from 'bullmq';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MunicipalitiesRepository } from '../municipalities/municipalities.repository.js';
import type { ReanalysisService } from '../reports/reanalysis.service.js';
import type { PipelineOutcome, ReportPipeline } from '../reports/report-pipeline.js';
import { ReportProcessingProcessor } from './report-processing.processor.js';

const REPORT = 'rep_01jf3k8q2m7x9v4t6r1p0s5n8b';
const FOLLOWER = 'fol_01jf3k8q2m7x9v4t6r1p0s5n8b';

/** The processor with every queue recorded, around the parts of the pipeline a test needs. */
function processorWith(pipeline: Partial<ReportPipeline>) {
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  const queue = () => ({ add: vi.fn(), addBulk: vi.fn() });
  const [reports, indexSync, translation, notifications] = [queue(), queue(), queue(), queue()];
  const processor = new ReportProcessingProcessor(
    pipeline as ReportPipeline,
    {} as ReanalysisService,
    {} as MunicipalitiesRepository,
    reports as unknown as Queue,
    indexSync as unknown as Queue,
    translation as unknown as Queue,
    notifications as unknown as Queue,
  );
  return { processor, reports, notifications };
}

describe('ReportProcessingProcessor', () => {
  afterEach(() => vi.restoreAllMocks());

  it('frees the ID of a sweep job when it ends, so a try that was not counted is made again', async () => {
    const { processor, reports } = processorWith({
      adoptUnassigned: vi.fn().mockResolvedValue([]),
      findStuck: vi.fn().mockResolvedValue([{ id: REPORT, attempts: 1 }]),
    });

    await processor.process({ id: '1', data: { sweep: true }, attemptsMade: 0 } as Job);

    expect(reports.addBulk).toHaveBeenCalledWith([
      {
        name: 'process',
        data: { reportId: REPORT },
        opts: { jobId: `${REPORT}-retry-1`, removeOnComplete: true, removeOnFail: true },
      },
    ]);
  });

  it('queues a confirmation email only for a follow that waits for one', async () => {
    const saved = { issueId: 'iss_1', municipalityId: 'mun_demo' };
    const emailsAfter = async (outcome: PipelineOutcome) => {
      const { processor, notifications } = processorWith({
        process: vi.fn().mockResolvedValue(outcome),
      });
      const data = { reportId: REPORT };
      await processor.process({ id: '1', data, attemptsMade: 0, opts: {} } as Job);
      return notifications.add.mock.calls;
    };

    for (const result of ['created', 'upvoted'] as const) {
      expect(await emailsAfter({ result, ...saved, confirmFollower: FOLLOWER })).toEqual([
        [
          QUEUES.notifications,
          expect.objectContaining({ confirmFollower: FOLLOWER }),
          FOLLOWER_EMAIL_JOB_OPTIONS,
        ],
      ]);
      expect(await emailsAfter({ result, ...saved })).toEqual([]);
    }
  });
});
