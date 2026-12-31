import { Logger } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MunicipalitiesRepository } from '../municipalities/municipalities.repository.js';
import type { ReanalysisService } from '../reports/reanalysis.service.js';
import type { ReportPipeline } from '../reports/report-pipeline.js';
import { ReportProcessingProcessor } from './report-processing.processor.js';

const REPORT = 'rep_01jf3k8q2m7x9v4t6r1p0s5n8b';

/** The processor with every queue recorded, around the parts of the pipeline a test needs. */
function processorWith(pipeline: Partial<ReportPipeline>) {
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  const queue = () => ({ add: vi.fn(), addBulk: vi.fn() });
  const [reports, indexSync, translation] = [queue(), queue(), queue()];
  const processor = new ReportProcessingProcessor(
    pipeline as ReportPipeline,
    {} as ReanalysisService,
    {} as MunicipalitiesRepository,
    reports as unknown as Queue,
    indexSync as unknown as Queue,
    translation as unknown as Queue,
  );
  return { processor, reports };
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
});
