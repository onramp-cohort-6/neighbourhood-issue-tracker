import 'reflect-metadata';
import { Test, type TestingModule } from '@nestjs/testing';
import {
  TenantDbProvider,
  asc,
  eq,
  geoPoint,
  inArray,
  municipalitySchema,
  newId,
  newRefCode,
  type MunicipalityDb,
} from '@nit/db';
import { RESOLUTION_FLAG_AT_CONFIDENCE, type CivicAI } from '@nit/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CIVIC_AI, FakeCivicAI } from '../src/ai/fake-civic-ai.js';
import { InfraModule } from '../src/infra/infra.module.js';
import { ResolutionCheckService } from '../src/resolution/resolution-check.service.js';

const { issue, issueEvent, issueMedia, outbox } = municipalitySchema;

describe('Resolution check (e2e)', () => {
  let moduleRef: TestingModule;
  let checks: ResolutionCheckService;
  let ai: CivicAI;
  let db: MunicipalityDb;
  const issueIds: string[] = [];

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [InfraModule],
      providers: [{ provide: CIVIC_AI, useClass: FakeCivicAI }, ResolutionCheckService],
    }).compile();
    checks = moduleRef.get(ResolutionCheckService);
    ai = moduleRef.get(CIVIC_AI);
    db = await moduleRef.get(TenantDbProvider).forMunicipality('mun_demo');
  });

  afterAll(async () => {
    if (issueIds.length > 0) {
      await db.delete(outbox).where(inArray(outbox.aggregateId, issueIds));
      await db.delete(issue).where(inArray(issue.id, issueIds));
    }
    await moduleRef.close();
  });

  async function resolvedIssue(status: 'resolved' | 'in_progress' = 'resolved') {
    const id = newId('issue');
    issueIds.push(id);
    await db.insert(issue).values({
      id,
      refCode: newRefCode(),
      category: 'pothole',
      severity: 'medium',
      status,
      titleEn: 'Pothole',
      location: geoPoint({ lat: 33.89, lng: 35.5 }),
      reportedAt: new Date(),
      resolvedAt: status === 'resolved' ? new Date() : null,
    });
    const photo = { issueId: id, contentType: 'image/jpeg' as const, bytes: 1 };
    await db.insert(issueMedia).values([
      { ...photo, id: newId('media'), kind: 'report', path: `reports/${id}.jpg` },
      { ...photo, id: newId('media'), kind: 'resolution', path: `resolutions/${id}.jpg` },
    ]);
    return id;
  }

  const events = (id: string) =>
    db.select().from(issueEvent).where(eq(issueEvent.issueId, id)).orderBy(asc(issueEvent.id));

  it('keeps which model and prompt gave the opinion, as the other entries do', async () => {
    const id = await resolvedIssue();
    const meta = { model: 'test-model', promptVersion: 'verify-resolution.v1', latencyMs: 30 };
    vi.spyOn(ai, 'verifyResolution').mockResolvedValueOnce({
      verdict: 'resolved',
      confidence: 0.8,
      meta,
    });

    await checks.check('mun_demo', id);

    expect((await events(id)).at(-1)?.data).toEqual({
      reason: 'RESOLUTION_CHECK',
      verdict: 'resolved',
      confidence: 0.8,
      ai: meta,
    });
  });

  it("writes the AI's opinion on the photos of the fix to the issue's history", async () => {
    const id = await resolvedIssue();
    const spy = vi
      .spyOn(ai, 'verifyResolution')
      .mockResolvedValueOnce({ verdict: 'not_resolved', confidence: 0.85 });

    expect(await checks.check('mun_demo', id)).toBe('not_resolved');

    expect(spy).toHaveBeenCalledWith({
      category: 'pothole',
      title: { en: 'Pothole' },
      beforePhotoPaths: [`reports/${id}.jpg`],
      afterPhotoPaths: [`resolutions/${id}.jpg`],
    });
    const history = await events(id);
    expect(history.at(-1)).toMatchObject({ type: 'note', actorType: 'system' });
    expect(history.at(-1)?.data).toEqual({
      reason: 'RESOLUTION_CHECK',
      verdict: 'not_resolved',
      confidence: 0.85,
    });
    // An opinion only: the issue is still resolved, and the change reaches the index.
    const [row] = await db.select().from(issue).where(eq(issue.id, id));
    expect(row?.status).toBe('resolved');
    expect(await db.select().from(outbox).where(eq(outbox.aggregateId, id))).toHaveLength(1);
    spy.mockRestore();
  });

  /** What the API writes when staff resolve an issue. */
  const resolvedWith = (id: string, photos: number) =>
    db.insert(issueEvent).values({
      issueId: id,
      type: 'status_changed',
      actorType: 'staff',
      fromStatus: 'in_progress',
      toStatus: 'resolved',
      data: { photos },
    });

  it('judges an issue resolved twice on the photos of the last fix only', async () => {
    const id = await resolvedIssue();
    await resolvedWith(id, 1);
    await db.insert(issueMedia).values({
      id: newId('media'),
      issueId: id,
      contentType: 'image/jpeg',
      bytes: 1,
      kind: 'resolution',
      path: `resolutions/${id}-second.jpg`,
      createdAt: new Date(Date.now() + 1_000),
    });
    await resolvedWith(id, 1);
    const spy = vi
      .spyOn(ai, 'verifyResolution')
      .mockResolvedValueOnce({ verdict: 'resolved', confidence: 0.9 });

    expect(await checks.check('mun_demo', id)).toBe('resolved');
    expect(spy.mock.calls[0]?.[0].afterPhotoPaths).toEqual([`resolutions/${id}-second.jpg`]);
    spy.mockRestore();
  });

  it('drops an opinion on a fix that was replaced while the AI was looking', async () => {
    const id = await resolvedIssue();
    const spy = vi.spyOn(ai, 'verifyResolution').mockImplementationOnce(async () => {
      await db
        .update(issue)
        .set({ resolvedAt: new Date(Date.now() + 60_000) })
        .where(eq(issue.id, id));
      return { verdict: 'not_resolved', confidence: 0.9 };
    });

    expect(await checks.check('mun_demo', id)).toBeNull();
    expect(await events(id)).toHaveLength(0);
    spy.mockRestore();
  });

  it('asks once for one fix, also when the job runs twice', async () => {
    const id = await resolvedIssue();
    await resolvedWith(id, 1);
    const spy = vi
      .spyOn(ai, 'verifyResolution')
      .mockResolvedValue({ verdict: 'resolved', confidence: 0.9 });

    expect(await checks.check('mun_demo', id)).toBe('resolved');
    expect(await checks.check('mun_demo', id)).toBeNull();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(await events(id)).toHaveLength(2);

    // Resolved again: a new fix, so a new opinion.
    await resolvedWith(id, 1);
    expect(await checks.check('mun_demo', id)).toBe('resolved');
    spy.mockRestore();
  });

  it('asks again when the AI could not be asked for a reason that may pass', async () => {
    const id = await resolvedIssue();
    const spy = vi
      .spyOn(ai, 'verifyResolution')
      .mockResolvedValueOnce({ busy: 'status 503' })
      .mockResolvedValueOnce({ verdict: 'resolved', confidence: 0.9 });
    // The job fails, so the queue runs it again; nothing is written meanwhile.
    await expect(checks.check('mun_demo', id)).rejects.toThrow('status 503');
    expect(await events(id)).toHaveLength(0);
    expect(await checks.check('mun_demo', id)).toBe('resolved');
    expect(await events(id)).toHaveLength(1);
    spy.mockRestore();
  });

  it('marks the issue for the manager when the AI is sure the problem is not fixed', async () => {
    const flagOf = async (id: string) =>
      (await db.select().from(issue).where(eq(issue.id, id)))[0]!;
    const opinions = [
      { verdict: 'not_resolved', confidence: RESOLUTION_FLAG_AT_CONFIDENCE, flagged: true },
      { verdict: 'not_resolved', confidence: RESOLUTION_FLAG_AT_CONFIDENCE - 0.1, flagged: false },
      { verdict: 'resolved', confidence: 0.99, flagged: false },
      { verdict: 'cannot_tell', confidence: 0.99, flagged: false },
    ] as const;
    for (const { verdict, confidence, flagged } of opinions) {
      const id = await resolvedIssue();
      const spy = vi.spyOn(ai, 'verifyResolution').mockResolvedValueOnce({ verdict, confidence });
      expect(await checks.check('mun_demo', id)).toBe(verdict);
      // An opinion: the issue stays resolved either way.
      expect(await flagOf(id)).toMatchObject({ status: 'resolved', needsReview: flagged });
      spy.mockRestore();
    }
  });

  it('writes nothing when nobody could look at the photos', async () => {
    const id = await resolvedIssue();
    const spy = vi
      .spyOn(ai, 'verifyResolution')
      .mockResolvedValueOnce({ verdict: 'cannot_tell', confidence: 0 });
    expect(await checks.check('mun_demo', id)).toBeNull();
    expect(await events(id)).toHaveLength(0);
    spy.mockRestore();
  });

  it('writes nothing without an opinion, or for an issue that is no longer resolved', async () => {
    const silent = await resolvedIssue();
    // The stand-in cannot look at photos.
    expect(await checks.check('mun_demo', silent)).toBeNull();
    expect(await events(silent)).toHaveLength(0);

    const reopened = await resolvedIssue('in_progress');
    const spy = vi.spyOn(ai, 'verifyResolution');
    expect(await checks.check('mun_demo', reopened)).toBeNull();
    expect(spy).not.toHaveBeenCalled();
    expect(await checks.check('mun_demo', newId('issue'))).toBeNull();
    spy.mockRestore();
  });
});
