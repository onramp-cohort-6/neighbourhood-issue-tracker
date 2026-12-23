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
import type { CivicAI } from '@nit/shared';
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
