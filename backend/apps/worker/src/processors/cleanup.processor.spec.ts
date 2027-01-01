import * as db from '@nit/db';
import type { MainDb, MunicipalityDb } from '@nit/db';
import type { Job } from 'bullmq';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../config/env.js';
import type { OrphanPhotosService } from '../media/orphan-photos.service.js';
import type { MunicipalitiesRepository } from '../municipalities/municipalities.repository.js';
import { CleanupProcessor } from './cleanup.processor.js';

vi.mock('@nit/db', async (original) => ({
  ...(await original<typeof import('@nit/db')>()),
  deleteStaleFollowers: vi.fn(async () => 0),
  deleteUnconfirmedFollowers: vi.fn(async () => 0),
  deletePublishedOutbox: vi.fn(async () => 0),
  deleteOldReports: vi.fn(async () => 4),
  deletePhotosOfClosedIssues: vi.fn(async () => 3),
}));

const DAY_MS = 86_400_000;

function cleanup(env: Pick<Env, 'REPORT_RETENTION_DAYS' | 'PHOTO_RETENTION_DAYS'>) {
  const mainDb = { delete: () => ({ where: async () => ({ rowCount: 0 }) }) };
  const municipalities = {
    forEachActive: async (work: (db: MunicipalityDb) => Promise<number>) => ({
      results: [{ municipalityId: 'mun_a', value: await work({} as MunicipalityDb) }],
      failed: ['mun_b'],
    }),
  };
  const sweep = vi.fn(async () => 0);
  const processor = new CleanupProcessor(
    mainDb as unknown as MainDb,
    municipalities as unknown as MunicipalitiesRepository,
    { sweep } as unknown as OrphanPhotosService,
    env as Env,
  );
  return { sweep, run: () => processor.process({ data: {}, attemptsMade: 0 } as Job) };
}

describe('The daily cleanup and the retention settings', () => {
  beforeEach(() => vi.clearAllMocks());

  it('deletes no report and no photo of an issue while the settings are 0', async () => {
    const { run, sweep } = cleanup({ REPORT_RETENTION_DAYS: 0, PHOTO_RETENTION_DAYS: 0 });

    expect(await run()).toMatchObject({ reports: 0, issuePhotos: 0 });
    expect(db.deleteOldReports).not.toHaveBeenCalled();
    expect(db.deletePhotosOfClosedIssues).not.toHaveBeenCalled();
    expect(sweep).toHaveBeenCalledOnce();
  });

  it('counts the days of each setting back from now, and removes the files last', async () => {
    const { run, sweep } = cleanup({ REPORT_RETENTION_DAYS: 30, PHOTO_RETENTION_DAYS: 90 });

    expect(await run()).toMatchObject({
      reports: 4,
      issuePhotos: 3,
      failedMunicipalities: ['mun_b'],
    });
    const daysBack = (calls: [unknown, Date][]) =>
      calls.map(([, before]) => Math.round((Date.now() - before.getTime()) / DAY_MS));
    expect(daysBack(vi.mocked(db.deleteOldReports).mock.calls)).toEqual([30]);
    expect(daysBack(vi.mocked(db.deletePhotosOfClosedIssues).mock.calls)).toEqual([90]);

    const order = (mock: { mock: { invocationCallOrder: number[] } }) =>
      mock.mock.invocationCallOrder[0] ?? 0;
    expect(order(sweep)).toBeGreaterThan(order(vi.mocked(db.deleteOldReports)));
    expect(order(sweep)).toBeGreaterThan(order(vi.mocked(db.deletePhotosOfClosedIssues)));
  });
});
