import 'reflect-metadata';
import { Test, type TestingModule } from '@nestjs/testing';
import {
  ISSUE_CHANGED_TOPIC,
  TenantDbProvider,
  and,
  asc,
  eq,
  geoPoint,
  inArray,
  mainSchema,
  municipalitySchema,
  newId,
  newRefCode,
  type MainDb,
  type MunicipalityDb,
} from '@nit/db';
import type { Translator } from '@nit/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TRANSLATOR } from '../src/ai/ai.module.js';
import { CIVIC_AI, FakeCivicAI } from '../src/ai/fake-civic-ai.js';
import { InfraModule, MAIN_DB } from '../src/infra/infra.module.js';
import { ReportPipeline } from '../src/reports/report-pipeline.js';
import { TranslationService } from '../src/translation/translation.service.js';

const { report, issueIndex } = mainSchema;
const { issue, outbox, fieldRole } = municipalitySchema;

/** Marks its work so a test can tell a translation from the original. */
class TaggingTranslator implements Translator {
  calls = 0;
  failFor = new Set<string>();
  async translate(input: { text: string; from: string; to: readonly string[] }) {
    this.calls += 1;
    return Object.fromEntries(
      input.to.filter((l) => !this.failFor.has(l)).map((l) => [l, `[${l}] ${input.text}`]),
    );
  }
}

describe('Translation job (e2e)', () => {
  let moduleRef: TestingModule;
  let service: TranslationService;
  let translator: TaggingTranslator;
  let mainDb: MainDb;
  let db: MunicipalityDb;
  const issueIds: string[] = [];
  const reportIds: string[] = [];
  const roleIds: string[] = [];

  beforeAll(async () => {
    translator = new TaggingTranslator();
    moduleRef = await Test.createTestingModule({
      imports: [InfraModule],
      providers: [
        { provide: CIVIC_AI, useClass: FakeCivicAI },
        { provide: TRANSLATOR, useValue: translator },
        ReportPipeline,
        TranslationService,
      ],
    }).compile();
    service = moduleRef.get(TranslationService);
    mainDb = moduleRef.get(MAIN_DB);
    db = await moduleRef.get(TenantDbProvider).forMunicipality('mun_demo');
  });

  afterAll(async () => {
    if (issueIds.length > 0) {
      await db.delete(outbox).where(inArray(outbox.aggregateId, issueIds));
      await db.delete(issue).where(inArray(issue.id, issueIds));
      await mainDb.delete(issueIndex).where(inArray(issueIndex.issueId, issueIds));
    }
    if (reportIds.length > 0) await mainDb.delete(report).where(inArray(report.id, reportIds));
    if (roleIds.length > 0) await db.delete(fieldRole).where(inArray(fieldRole.id, roleIds));
    await moduleRef.close();
  });

  /** An issue whose title and description exist in English only. */
  async function englishOnlyIssue(): Promise<string> {
    const id = newId('report');
    await mainDb.insert(report).values({
      id,
      refCode: newRefCode(),
      deviceKey: `test-${id}`,
      municipalityId: 'mun_demo',
      location: geoPoint({
        lat: 33.962 + Math.random() * 0.035,
        lng: 35.602 + Math.random() * 0.055,
      }),
      description: `Broken streetlight ${id}`,
      locale: 'en',
      photos: [{ path: `test/${id}.jpg`, contentType: 'image/jpeg', bytes: 1 }],
    });
    reportIds.push(id);
    const outcome = await moduleRef.get(ReportPipeline).process(id);
    const issueId = (outcome as { issueId: string }).issueId;
    issueIds.push(issueId);
    await db
      .update(issue)
      .set({
        titleEn: 'Broken streetlight',
        titleAr: null,
        titleFr: null,
        titleI18n: {},
        titleMt: [],
        descriptionEn: 'It has been dark for a week',
        descriptionAr: null,
        descriptionFr: null,
        descriptionI18n: {},
        descriptionMt: [],
      })
      .where(eq(issue.id, issueId));
    return issueId;
  }

  it('fills the missing languages of an issue, marks them as machine-written and syncs', async () => {
    const id = await englishOnlyIssue();
    const [before] = await db.select().from(issue).where(eq(issue.id, id));

    expect(await service.translateIssue(db, id)).toBe(true);

    const [after] = await db.select().from(issue).where(eq(issue.id, id));
    expect(after).toMatchObject({
      titleEn: 'Broken streetlight',
      titleAr: '[ar] Broken streetlight',
      titleFr: '[fr] Broken streetlight',
      descriptionFr: '[fr] It has been dark for a week',
    });
    expect([...(after ? after.titleMt : [])].sort()).toEqual(['ar', 'fr']);
    expect(after?.version).toBe((before?.version ?? 0) + 1);
    const changes = await db
      .select()
      .from(outbox)
      .where(and(eq(outbox.aggregateId, id), eq(outbox.topic, ISSUE_CHANGED_TOPIC)))
      .orderBy(asc(outbox.id));
    const latest = changes.at(-1)?.payload as { title: Record<string, string> } | undefined;
    expect(latest?.title.fr).toBe('[fr] Broken streetlight');

    // Nothing left to do: the model is not called again.
    const calls = translator.calls;
    expect(await service.translateIssue(db, id)).toBe(false);
    expect(translator.calls).toBe(calls);
  });

  it('leaves a language the model could not do for the next attempt', async () => {
    const id = await englishOnlyIssue();
    translator.failFor.add('fr');
    try {
      await service.translateIssue(db, id);
    } finally {
      translator.failFor.clear();
    }
    const [row] = await db.select().from(issue).where(eq(issue.id, id));
    expect(row?.titleFr).toBeNull();
    expect(row?.titleAr).toBe('[ar] Broken streetlight');
    expect((await service.missing(db)).map((r) => r.id)).toContain(id);

    await service.translateIssue(db, id);
    const [later] = await db.select().from(issue).where(eq(issue.id, id));
    // Translated from what the person wrote, not from the machine Arabic.
    expect(later?.titleFr).toBe('[fr] Broken streetlight');
  });

  describe('the sweep, for an issue the AI did not analyse', () => {
    const swept = async () => (await service.missing(db)).map((row) => row.id);

    /** As the pipeline writes it: a title in every language, the resident's words in one. */
    async function unanalysedIssue(description: string | null): Promise<string> {
      const id = await englishOnlyIssue();
      await db
        .update(issue)
        .set({ titleAr: 'بلاغ NIT-1', titleFr: 'Signalement NIT-1', descriptionEn: description })
        .where(eq(issue.id, id));
      return id;
    }

    it('takes a description that misses a language, though the titles are complete', async () => {
      const id = await unanalysedIssue('It has been dark for a week');
      expect(await swept()).toContain(id);

      // The translator is down: nothing is filled, and the sweep finds the issue again.
      translator.failFor.add('ar').add('fr');
      try {
        expect(await service.translateIssue(db, id)).toBe(false);
      } finally {
        translator.failFor.clear();
      }
      expect(await swept()).toContain(id);

      expect(await service.translateIssue(db, id)).toBe(true);
      const [row] = await db.select().from(issue).where(eq(issue.id, id));
      expect(row).toMatchObject({
        titleAr: 'بلاغ NIT-1',
        descriptionEn: 'It has been dark for a week',
        descriptionAr: '[ar] It has been dark for a week',
        descriptionFr: '[fr] It has been dark for a week',
      });
      expect(await swept()).not.toContain(id);
    });

    it('leaves an issue without a description alone', async () => {
      expect(await swept()).not.toContain(await unanalysedIssue(null));
    });
  });

  it('fills a field role, never overwriting what a person wrote', async () => {
    const id = newId('fieldRole');
    roleIds.push(id);
    await db.insert(fieldRole).values({
      id,
      nameEn: 'Parks',
      nameAr: 'الحدائق',
      descriptionEn: 'Trees and parks',
      categories: ['fallen_tree'],
    });

    expect(await service.translateFieldRole(db, id)).toBe(true);
    const [row] = await db.select().from(fieldRole).where(eq(fieldRole.id, id));
    expect(row).toMatchObject({
      nameAr: 'الحدائق',
      // Arabic comes first in the fallback order, so it is the source when both exist.
      nameFr: '[fr] الحدائق',
      descriptionAr: '[ar] Trees and parks',
    });
    expect(row?.nameMt).toEqual(['fr']);
  });
});
