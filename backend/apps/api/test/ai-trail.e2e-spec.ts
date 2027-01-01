import type { INestApplication } from '@nestjs/common';
import {
  TenantDbProvider,
  addReportToIssue,
  createIssueFromReport,
  inArray,
  mainSchema,
  municipalitySchema,
  newId,
  newRefCode,
  recordIssueChange,
  type MainDb,
  type MunicipalityDb,
  type NewIssueEvent,
} from '@nit/db';
import { issueDetailSchema, type IssueEvent } from '@nit/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAIN_DB } from '../src/infra/database/database.module.js';
import { SEEDED, signIn, startApp } from './support/app.js';

const { issue, fieldRole, outbox } = municipalitySchema;
const { issueIndex } = mainSchema;

const analysed = { model: 'vendor/vision-model', promptVersion: 'analyze-report.v3', latencyMs: 4 };
const routed = { model: 'vendor/vision-model', promptVersion: 'match-field-role.v1', latencyMs: 2 };
const compared = {
  model: 'vendor/vision-model',
  promptVersion: 'match-duplicate.v1',
  latencyMs: 3,
};
const checked = {
  model: 'vendor/vision-model',
  promptVersion: 'verify-resolution.v1',
  latencyMs: 5,
};
const noModel = { model: null, promptVersion: null, latencyMs: 0 };

/**
 * FR-21: the detail of an issue answers "why this category, why this team, why merged"
 * from the API alone. The entries are written here as the worker writes them.
 */
describe('Why the system decided, in the history of an issue (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let mainDb: MainDb;
  let db: MunicipalityDb;
  let roads: string;
  const tokens: Record<string, string> = {};
  const created: string[] = [];

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
    mainDb = app.get(MAIN_DB);
    db = await app.get(TenantDbProvider).forMunicipality('mun_demo');
    const rows = await db.select({ id: fieldRole.id, name: fieldRole.nameEn }).from(fieldRole);
    roads = rows.find((row) => row.name === 'Roads and sidewalks')!.id;
    for (const who of ['manager', 'viewer', 'roads'] as const) {
      tokens[who] = (await signIn(app, SEEDED[who])).accessToken;
    }
  });

  afterAll(async () => {
    if (created.length > 0) {
      await db.delete(outbox).where(inArray(outbox.aggregateId, created));
      await db.delete(issue).where(inArray(issue.id, created));
      await mainDb.delete(issueIndex).where(inArray(issueIndex.issueId, created));
    }
    await app.close();
  });

  async function newIssue(events: NewIssueEvent[]) {
    const { issueId } = await db.transaction((tx) =>
      createIssueFromReport(tx, {
        reportId: newId('report'),
        refCode: newRefCode(),
        status: 'reported',
        category: 'pothole',
        severity: 'medium',
        title: { en: 'Trail pothole' },
        description: null,
        location: { lat: 33.98, lng: 35.63 },
        fieldRoleId: roads,
        needsReview: false,
        reportedAt: new Date(),
        photos: [],
        events,
      }),
    );
    created.push(issueId);
    return issueId;
  }

  async function historyAs(who: string, issueId: string): Promise<IssueEvent[]> {
    const response = await request(http)
      .get(`/v1/staff/issues/${issueId}`)
      .set({ Authorization: `Bearer ${tokens[who]}` })
      .expect(200);
    return issueDetailSchema.parse(response.body).history;
  }

  /** The newest entry of a kind: the history comes newest first. */
  const entry = (history: IssueEvent[], type: IssueEvent['type']) =>
    history.find((event) => event.type === type)!;

  it('says why this category: the confidence, the model and the prompt', async () => {
    const issueId = await newIssue([
      {
        type: 'classified',
        actorType: 'system',
        data: { category: 'pothole', confidence: 0.82, ai: analysed },
      },
    ]);
    expect(entry(await historyAs('manager', issueId), 'classified')).toMatchObject({
      category: 'pothole',
      ai: {
        confidence: 0.82,
        model: 'vendor/vision-model',
        promptVersion: 'analyze-report.v3',
        verdict: null,
      },
      matchedBy: null,
      fieldRoleId: null,
    });
  });

  it('says why this team: chosen by the AI, or by the rule when no model answered', async () => {
    const byAi = await newIssue([
      {
        type: 'assigned',
        actorType: 'system',
        data: { fieldRoleId: roads, matchedBy: 'ai', ai: routed },
      },
    ]);
    expect(entry(await historyAs('manager', byAi), 'assigned')).toMatchObject({
      actorType: 'system',
      fieldRoleId: roads,
      matchedBy: 'ai',
      ai: {
        confidence: null,
        model: 'vendor/vision-model',
        promptVersion: 'match-field-role.v1',
        verdict: null,
      },
    });

    const byRule = await newIssue([
      {
        type: 'assigned',
        actorType: 'system',
        data: { fieldRoleId: roads, matchedBy: 'rule', ai: noModel },
      },
    ]);
    expect(entry(await historyAs('manager', byRule), 'assigned')).toMatchObject({
      fieldRoleId: roads,
      matchedBy: 'rule',
      ai: null,
    });
  });

  it('says why merged: the verdict of the AI, or the fixed rule', async () => {
    const issueId = await newIssue([]);
    await db.transaction((tx) =>
      addReportToIssue(tx, {
        issueId,
        reportId: newId('report'),
        data: { matchedBy: 'rule' },
      }),
    );
    expect(entry(await historyAs('manager', issueId), 'upvoted')).toMatchObject({
      matchedBy: 'rule',
      ai: null,
    });

    await db.transaction((tx) =>
      addReportToIssue(tx, {
        issueId,
        reportId: newId('report'),
        data: { matchedBy: 'ai', verdict: 'same', confidence: 0.91, ai: compared },
      }),
    );
    expect(entry(await historyAs('manager', issueId), 'upvoted')).toMatchObject({
      matchedBy: 'ai',
      ai: {
        confidence: 0.91,
        model: 'vendor/vision-model',
        promptVersion: 'match-duplicate.v1',
        verdict: 'same',
      },
    });
  });

  it('says what the AI thought of a suggested duplicate and of the photos of a fix', async () => {
    const other = await newIssue([]);
    const issueId = await newIssue([
      {
        type: 'note',
        actorType: 'system',
        data: {
          reason: 'POSSIBLE_DUPLICATE',
          possibleDuplicateOf: other,
          matchedBy: 'ai',
          verdict: 'unsure',
          confidence: 0.55,
          ai: compared,
        },
      },
    ]);
    expect(entry(await historyAs('manager', issueId), 'note')).toMatchObject({
      reason: 'POSSIBLE_DUPLICATE',
      matchedBy: 'ai',
      ai: { confidence: 0.55, verdict: 'unsure', promptVersion: 'match-duplicate.v1' },
    });

    await db.transaction((tx) =>
      recordIssueChange(tx, issueId, [
        {
          type: 'note',
          actorType: 'system',
          data: { reason: 'RESOLUTION_CHECK', verdict: 'resolved', confidence: 0.8, ai: checked },
        },
      ]),
    );
    expect(entry(await historyAs('manager', issueId), 'note')).toMatchObject({
      reason: 'RESOLUTION_CHECK',
      matchedBy: null,
      ai: {
        confidence: 0.8,
        verdict: 'resolved',
        model: 'vendor/vision-model',
        promptVersion: 'verify-resolution.v1',
      },
    });
  });

  it('keeps what the AI said for managers: a viewer and a field officer get the outcome only', async () => {
    const issueId = await newIssue([
      {
        type: 'classified',
        actorType: 'system',
        data: { category: 'pothole', confidence: 0.82, ai: analysed },
      },
      {
        type: 'assigned',
        actorType: 'system',
        data: { fieldRoleId: roads, matchedBy: 'ai', ai: routed },
      },
    ]);
    for (const who of ['viewer', 'roads']) {
      const history = await historyAs(who, issueId);
      expect(history.map((event) => event.ai)).toEqual(history.map(() => null));
      expect(entry(history, 'classified').category).toBe('pothole');
      expect(entry(history, 'assigned')).toMatchObject({ fieldRoleId: roads, matchedBy: 'ai' });
    }
  });

  it('has nothing from the AI on what people did, and shows the team staff chose', async () => {
    const issueId = await newIssue([]);
    const before = await request(http)
      .get(`/v1/staff/issues/${issueId}`)
      .set({ Authorization: `Bearer ${tokens.manager}` })
      .expect(200);
    await request(http)
      .patch(`/v1/staff/issues/${issueId}/assignment`)
      .set({ Authorization: `Bearer ${tokens.manager}` })
      .send({ fieldRoleId: roads, version: before.body.version })
      .expect(200);

    const history = await historyAs('manager', issueId);
    expect(entry(history, 'assigned')).toMatchObject({
      actorType: 'staff',
      fieldRoleId: roads,
      matchedBy: null,
      ai: null,
    });
    expect(entry(history, 'created')).toMatchObject({
      ai: null,
      matchedBy: null,
      fieldRoleId: null,
      category: null,
    });
  });
});
