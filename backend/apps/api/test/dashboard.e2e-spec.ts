import type { INestApplication } from '@nestjs/common';
import {
  TenantDbProvider,
  createIssueFromReport,
  eq,
  inArray,
  mainSchema,
  municipalitySchema,
  newId,
  newRefCode,
  recordIssueChange,
  sql,
  type MainDb,
  type MunicipalityDb,
} from '@nit/db';
import { dashboardSummarySchema, type IssueStatus } from '@nit/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAIN_DB } from '../src/infra/database/database.module.js';
import { SEEDED, signIn, startApp } from './support/app.js';

const { issue, fieldRole, outbox } = municipalitySchema;
const { issueIndex } = mainSchema;

/**
 * The figures the official topic names for the dashboard: resolution rate, average
 * resolution time and recent activity. Each is held against a query written here.
 */
describe('Dashboard figures (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let mainDb: MainDb;
  let db: MunicipalityDb;
  let roles: Map<string, string>;
  const tokens: Record<string, string> = {};
  const created: string[] = [];

  beforeAll(async () => {
    app = await startApp();
    http = app.getHttpServer();
    mainDb = app.get(MAIN_DB);
    db = await app.get(TenantDbProvider).forMunicipality('mun_demo');
    const rows = await db.select({ id: fieldRole.id, name: fieldRole.nameEn }).from(fieldRole);
    roles = new Map(rows.map((row) => [row.name as string, row.id]));
    for (const who of ['manager', 'roads'] as const) {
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

  const HOUR = 3_600_000;

  /** An issue reported `hoursAgo` ago, and resolved `resolvedAfterHours` later when given. */
  async function newIssue(
    change: {
      status?: IssueStatus;
      hoursAgo?: number;
      resolvedAfterHours?: number;
      team?: string;
    } = {},
  ) {
    const reportedAt = new Date(Date.now() - (change.hoursAgo ?? 0) * HOUR);
    const refCode = newRefCode();
    const { issueId } = await db.transaction((tx) =>
      createIssueFromReport(tx, {
        reportId: newId('report'),
        refCode,
        status: change.status === 'rejected' ? 'rejected' : 'reported',
        category: 'pothole',
        severity: 'medium',
        title: { en: 'Dashboard pothole' },
        description: null,
        location: { lat: 33.98, lng: 35.63 },
        fieldRoleId: roles.get(change.team ?? 'Roads and sidewalks') ?? null,
        needsReview: false,
        reportedAt,
        photos: [],
      }),
    );
    created.push(issueId);
    if (change.status && !['reported', 'rejected'].includes(change.status)) {
      const resolvedAt =
        change.resolvedAfterHours === undefined
          ? null
          : new Date(reportedAt.getTime() + change.resolvedAfterHours * HOUR);
      await db.transaction(async (tx) => {
        await tx
          .update(issue)
          .set({ status: change.status, resolvedAt })
          .where(eq(issue.id, issueId));
        await recordIssueChange(tx, issueId, [
          {
            type: 'status_changed',
            actorType: 'staff',
            fromStatus: 'reported',
            toStatus: change.status,
          },
        ]);
      });
    }
    return { issueId, refCode };
  }

  const summaryAs = async (who: string) => {
    const response = await request(http)
      .get('/v1/staff/dashboard/summary')
      .set({ Authorization: `Bearer ${tokens[who]}` })
      .expect(200);
    return dashboardSummarySchema.parse(response.body);
  };

  /** The same figures, asked of the database directly. */
  async function direct() {
    const { rows } = await db.execute<{
      reported: number;
      resolved: number;
      average: number | null;
    }>(
      sql`select
            count(*) filter (where reported_at > now() - interval '30 days'
                               and status not in ('rejected', 'duplicate'))::int as reported,
            count(*) filter (where reported_at > now() - interval '30 days'
                               and status = 'resolved')::int as resolved,
            (avg(extract(epoch from resolved_at - reported_at) / 3600)
               filter (where resolved_at > now() - interval '30 days'))::float8 as average
          from issue`,
    );
    return rows[0]!;
  }

  it('gives the resolution rate and the average time, equal to a direct query', async () => {
    // Known issues among whatever the database holds: 10 h and 30 h to resolve.
    await newIssue({ status: 'resolved', hoursAgo: 40, resolvedAfterHours: 10 });
    await newIssue({ status: 'resolved', hoursAgo: 40, resolvedAfterHours: 30 });
    await newIssue();

    const summary = await summaryAs('manager');
    const { reported, resolved, average } = await direct();

    expect(reported).toBeGreaterThanOrEqual(3);
    expect(summary.resolutionRate).toBeCloseTo(resolved / reported, 3);
    expect(summary.averageHoursToResolve).toBeCloseTo(average!, 1);
    expect(summary.medianHoursToResolve).not.toBeNull();
  });

  it('counts in the rate what was reported in the last 30 days and is a real issue', async () => {
    const before = await direct();

    // Not issues to resolve: a report that was no civic issue, and a second copy.
    await newIssue({ status: 'rejected' });
    await newIssue({ status: 'duplicate' });
    // Reported 40 days ago, resolved yesterday: outside the rate, inside the average.
    await newIssue({ status: 'resolved', hoursAgo: 40 * 24, resolvedAfterHours: 39 * 24 });
    expect((await summaryAs('manager')).resolutionRate).toBeCloseTo(
      before.resolved / before.reported,
      3,
    );

    await newIssue({ status: 'resolved', hoursAgo: 5, resolvedAfterHours: 2 });
    expect((await summaryAs('manager')).resolutionRate).toBeCloseTo(
      (before.resolved + 1) / (before.reported + 1),
      3,
    );
  });

  it('lists the latest activity, newest first: new issues, status changes and upvotes', async () => {
    const first = await newIssue();
    const second = await newIssue({ status: 'acknowledged' });
    await db.transaction((tx) =>
      recordIssueChange(tx, first.issueId, [
        { type: 'upvoted', actorType: 'resident' },
        // Not activity for the board: a note the system wrote, a classification.
        { type: 'note', actorType: 'system', data: { reason: 'POSSIBLE_DUPLICATE' } },
        { type: 'classified', actorType: 'system', data: { category: 'pothole' } },
      ]),
    );

    const { recentActivity } = await summaryAs('manager');

    expect(recentActivity.length).toBeLessThanOrEqual(10);
    expect(recentActivity.slice(0, 4)).toMatchObject([
      { type: 'upvoted', issueId: first.issueId, refCode: first.refCode, actorType: 'resident' },
      {
        type: 'status_changed',
        issueId: second.issueId,
        fromStatus: 'reported',
        toStatus: 'acknowledged',
        actorType: 'staff',
      },
      { type: 'created', issueId: second.issueId, refCode: second.refCode },
      { type: 'created', issueId: first.issueId, title: { en: 'Dashboard pothole' } },
    ]);
    const ids = recentActivity.map((entry) => entry.id);
    expect(ids).toEqual([...ids].sort((a, b) => b - a));
    expect(new Set(recentActivity.map((entry) => entry.type))).not.toContain('note');
  });

  it("shows a field officer the activity of their own team's issues only", async () => {
    const theirs = await newIssue();
    const others = await newIssue({ team: 'Street lighting' });

    const { recentActivity, resolutionRate } = await summaryAs('roads');
    const issues = recentActivity.map((entry) => entry.issueId);

    expect(issues).toContain(theirs.issueId);
    expect(issues).not.toContain(others.issueId);
    expect(resolutionRate).not.toBeNull();
  });
});
