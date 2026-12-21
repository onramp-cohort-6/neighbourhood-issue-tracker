import type { INestApplication } from '@nestjs/common';
import {
  ISSUE_CHANGED_TOPIC,
  TenantDbProvider,
  and,
  eq,
  inArray,
  mainSchema,
  municipalitySchema,
  syncIssueIndex,
  type IssueSnapshot,
  type MainDb,
  type MunicipalityDb,
} from '@nit/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAIN_DB } from '../src/infra/database/database.module.js';
import { startApp } from './support/app.js';

const { issueIndex } = mainSchema;
const { outbox } = municipalitySchema;
const MUNICIPALITY = 'mun_demo';

describe('Issue index sync (e2e)', () => {
  let app: INestApplication;
  let mainDb: MainDb;
  let db: MunicipalityDb;
  const run = Date.now().toString(36);
  const good = `iss_e2egood${run}`;
  const bad = `iss_e2ebad${run}`;

  const snapshot = (id: string, category: string): IssueSnapshot => ({
    id,
    refCode: `E2E-${id.slice(-6).toUpperCase()}`,
    status: 'reported',
    category: category as IssueSnapshot['category'],
    severity: 'medium',
    title: { en: 'Sync test', ar: null, fr: null, i18n: {} },
    lat: 33.98,
    lng: 35.63,
    upvoteCount: 0,
    needsReview: false,
    reportedAt: new Date().toISOString(),
    resolvedAt: null,
    updatedAt: new Date().toISOString(),
    version: 1,
  });

  beforeAll(async () => {
    app = await startApp();
    mainDb = app.get(MAIN_DB);
    db = await app.get(TenantDbProvider).forMunicipality(MUNICIPALITY);
  });

  afterAll(async () => {
    await db.delete(outbox).where(inArray(outbox.aggregateId, [good, bad]));
    await mainDb.delete(issueIndex).where(inArray(issueIndex.issueId, [good, bad]));
    await app.close();
  });

  it('copies the rest of a batch when the index refuses one issue', async () => {
    // A category the main database does not accept yet, e.g. added on one side first.
    await db.insert(outbox).values([
      {
        topic: ISSUE_CHANGED_TOPIC,
        aggregateId: bad,
        payload: snapshot(bad, 'not_a_category') as unknown as Record<string, unknown>,
      },
      {
        topic: ISSUE_CHANGED_TOPIC,
        aggregateId: good,
        payload: snapshot(good, 'pothole') as unknown as Record<string, unknown>,
      },
    ]);

    const result = await syncIssueIndex({ mainDb, tenantDb: db, municipalityId: MUNICIPALITY });

    expect(result.failed).toEqual([bad]);
    const indexed = await mainDb
      .select({ id: issueIndex.issueId })
      .from(issueIndex)
      .where(
        and(eq(issueIndex.municipalityId, MUNICIPALITY), inArray(issueIndex.issueId, [good, bad])),
      );
    expect(indexed.map((row) => row.id)).toEqual([good]);

    const pending = await db
      .select({ id: outbox.aggregateId, publishedAt: outbox.publishedAt })
      .from(outbox)
      .where(inArray(outbox.aggregateId, [good, bad]));
    expect(pending.find((row) => row.id === good)?.publishedAt).not.toBeNull();
    // The refused one waits for the next run instead of being lost.
    expect(pending.find((row) => row.id === bad)?.publishedAt).toBeNull();
  });
});
