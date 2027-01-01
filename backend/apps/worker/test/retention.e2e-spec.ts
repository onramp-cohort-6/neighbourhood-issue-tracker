import 'reflect-metadata';
import { Test, type TestingModule } from '@nestjs/testing';
import {
  TenantDbProvider,
  deleteOldReports,
  deletePhotosOfClosedIssues,
  geoPoint,
  inArray,
  mainSchema,
  municipalitySchema,
  newId,
  newRefCode,
  type MainDb,
  type MunicipalityDb,
} from '@nit/db';
import { REPORT_MAX_ATTEMPTS, type IssueStatus } from '@nit/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InfraModule, MAIN_DB } from '../src/infra/infra.module.js';

const { issueIndex, report } = mainSchema;
const { issue, issueMedia } = municipalitySchema;

const MUNICIPALITY = 'mun_demo';
const location = geoPoint({ lat: 33.98, lng: 35.63 });
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
const CUTOFF = daysAgo(30);

/**
 * The deletes look at every row of the database, so each test runs in a transaction that is
 * taken back: a developer's own old reports and photos are never lost to a test.
 */
async function takenBack<D extends MainDb | MunicipalityDb>(
  db: D,
  work: (tx: D) => Promise<void>,
): Promise<void> {
  const done = new Error('taken back');
  await expect(
    (db as MainDb).transaction(async (tx) => {
      await work(tx as unknown as D);
      throw done;
    }),
  ).rejects.toBe(done);
}

describe('Retention (e2e)', () => {
  let moduleRef: TestingModule;
  let mainDb: MainDb;
  let tenantDb: MunicipalityDb;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [InfraModule] }).compile();
    mainDb = moduleRef.get(MAIN_DB);
    tenantDb = await moduleRef.get(TenantDbProvider).forMunicipality(MUNICIPALITY);
  });

  afterAll(() => moduleRef?.close());

  it('deletes the reports of issues closed long ago, and those given up on', async () => {
    await takenBack(mainDb, async (tx) => {
      const ids: Record<string, string> = {};
      const base = (name: string) => {
        const id = newId('report');
        ids[name] = id;
        return {
          id,
          refCode: newRefCode(),
          deviceKey: `test-${id}`,
          municipalityId: MUNICIPALITY,
          location,
          locale: 'en',
          photos: [
            { path: `reports/2097/12/${id}.jpg`, contentType: 'image/jpeg' as const, bytes: 1 },
          ],
          createdAt: daysAgo(400),
        };
      };
      const ofIssue = async (name: string, status: IssueStatus, changed: Date) => {
        const issueId = newId('issue');
        await tx.insert(issueIndex).values({
          municipalityId: MUNICIPALITY,
          issueId,
          refCode: newRefCode(),
          status,
          category: 'pothole',
          severity: 'medium',
          location,
          reportedAt: daysAgo(400),
          updatedAt: changed,
          sourceVersion: 1,
        });
        await tx.insert(report).values({ ...base(name), status: 'routed', issueId });
      };
      await ofIssue('resolved long ago', 'resolved', daysAgo(31));
      await ofIssue('rejected long ago', 'rejected', daysAgo(31));
      await ofIssue('resolved lately', 'resolved', daysAgo(29));
      await ofIssue('still open', 'in_progress', daysAgo(300));
      await tx.insert(report).values([
        { ...base('given up'), attempts: REPORT_MAX_ATTEMPTS },
        // Adopted from the unassigned pool: as old as its adoption.
        { ...base('given up lately'), attempts: REPORT_MAX_ATTEMPTS, adoptedAt: daysAgo(3) },
        { ...base('still tried'), attempts: REPORT_MAX_ATTEMPTS - 1 },
        { ...base('unassigned'), municipalityId: null, status: 'unassigned' as const },
        { ...base('not in the index'), status: 'routed' as const, issueId: newId('issue') },
      ]);

      expect(await deleteOldReports(tx, CUTOFF)).toBeGreaterThanOrEqual(3);

      const left = await tx
        .select({ id: report.id })
        .from(report)
        .where(inArray(report.id, Object.values(ids)));
      const names = Object.keys(ids).filter((name) => left.some(({ id }) => id === ids[name]));
      expect(names).toEqual([
        'resolved lately',
        'still open',
        'given up lately',
        'still tried',
        'unassigned',
        'not in the index',
      ]);
    });
  });

  it('deletes the photos of issues closed long ago, and keeps the issues', async () => {
    await takenBack(tenantDb, async (tx) => {
      const ids: Record<string, string> = {};
      const add = async (name: string, status: IssueStatus, changed: Date) => {
        const id = newId('issue');
        ids[name] = id;
        await tx.insert(issue).values({
          id,
          refCode: newRefCode(),
          status,
          category: 'pothole',
          severity: 'medium',
          location,
          titleEn: name,
          reportedAt: daysAgo(400),
          resolvedAt: status === 'resolved' ? changed : null,
          updatedAt: changed,
        });
        await tx.insert(issueMedia).values(
          (['report', 'resolution'] as const).map((kind) => {
            const media = newId('media');
            const path = `reports/2097/12/${media}.jpg`;
            const contentType = 'image/jpeg' as const;
            return { id: media, issueId: id, kind, path, contentType, bytes: 1 };
          }),
        );
      };
      await add('resolved long ago', 'resolved', daysAgo(31));
      await add('duplicate long ago', 'duplicate', daysAgo(31));
      await add('resolved lately', 'resolved', daysAgo(29));
      await add('still open', 'acknowledged', daysAgo(300));

      expect(await deletePhotosOfClosedIssues(tx, CUTOFF)).toBeGreaterThanOrEqual(4);

      const all = Object.values(ids);
      const photos = await tx
        .select({ issueId: issueMedia.issueId })
        .from(issueMedia)
        .where(inArray(issueMedia.issueId, all));
      const withPhotos = Object.keys(ids).filter((name) =>
        photos.some(({ issueId }) => issueId === ids[name]),
      );
      expect(withPhotos).toEqual(['resolved lately', 'still open']);
      const issues = await tx.select({ id: issue.id }).from(issue).where(inArray(issue.id, all));
      expect(issues).toHaveLength(4);
    });
  });
});
