import { Processor } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import {
  TenantDbProvider,
  digestIssues,
  managerEmails,
  markDigestEmailed,
  saveDigest,
  type MainDb,
} from '@nit/db';
import { Mailer } from '@nit/mail';
import {
  QUEUES,
  digestFigures,
  digestPeriod,
  summarizeDigestRequestSchema,
  type CivicAI,
  type JobPayload,
} from '@nit/shared';
import { CIVIC_AI } from '../ai/fake-civic-ai.js';
import { digestEmail, templateSummary } from '../digest/digest-texts.js';
import { MAIN_DB } from '../infra/infra.module.js';
import { JobProcessor } from '../jobs/job-processor.js';
import { MunicipalitiesRepository } from '../municipalities/municipalities.repository.js';

/**
 * Mondays at 08:00: the last seven days of every active municipality, stored and emailed
 * to its managers. Safe to run twice: the week's row is written again and nobody is
 * emailed a second time. The AI only words the summary; without it, or when it fails,
 * the backend's own sentences are used.
 */
@Processor(QUEUES.digest)
export class DigestProcessor extends JobProcessor<typeof QUEUES.digest> {
  constructor(
    @Inject(MAIN_DB) private readonly mainDb: MainDb,
    @Inject(TenantDbProvider) private readonly tenants: TenantDbProvider,
    @Inject(MunicipalitiesRepository) private readonly municipalities: MunicipalitiesRepository,
    @Inject(CIVIC_AI) private readonly ai: CivicAI,
    @Inject(Mailer) private readonly mailer: Mailer,
  ) {
    super(QUEUES.digest);
  }

  async handle(job: JobPayload<typeof QUEUES.digest>): Promise<object> {
    if (job.municipalityId) return this.digestOf(job.municipalityId);
    const outcome = await this.municipalities.forEachActive((_db, id) => this.digestOf(id));
    return { digests: outcome.results.length, failedMunicipalities: outcome.failed };
  }

  /** `emailed`: managers emailed now. `byAi`: the AI wrote the summary. */
  async digestOf(
    municipalityId: string,
    now = new Date(),
  ): Promise<{ weekStart: string; byAi: boolean; emailed: number; notSent: number }> {
    const db = await this.tenants.forMunicipality(municipalityId);
    const period = digestPeriod(now);
    // The fortnight up to the end of the period: the week, and the one it is compared with.
    const figures = digestFigures(
      await digestIssues(db, digestPeriod(new Date(period.from)).from),
      period,
    );
    // Parsed: the AI is sent the contract's fields and nothing else.
    const request = summarizeDigestRequestSchema.parse({ municipalityId, ...figures });
    const written = await this.ai.summarizeDigest(request).catch(() => null);
    const summary = { ...templateSummary(figures), ...written?.summary };
    const saved = await saveDigest(db, {
      figures,
      summary,
      written: Object.keys(written?.summary ?? {}),
    });
    const result = { weekStart: period.from, byAi: written !== null, emailed: 0, notSent: 0 };
    if (!saved.toEmail || !(await markDigestEmailed(db, period.from))) return result;
    // A failed email is counted, not retried: a retry would email the others again.
    for (const email of await managerEmails(this.mainDb, municipalityId)) {
      await this.mailer.send(digestEmail(email, figures, summary)).then(
        () => (result.emailed += 1),
        () => (result.notSent += 1),
      );
    }
    return result;
  }
}
