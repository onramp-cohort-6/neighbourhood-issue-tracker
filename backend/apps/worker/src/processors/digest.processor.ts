import { InjectQueue, Processor } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import {
  TenantDbProvider,
  activeManagers,
  digestIssues,
  findDigest,
  markDigestEmailed,
  markDigestSentTo,
  saveDigest,
  type MainDb,
  type MunicipalityDb,
  type StoredDigest,
} from '@nit/db';
import { Mailer } from '@nit/mail';
import {
  DIGEST_RETRY_JOB_OPTIONS,
  QUEUES,
  digestFigures,
  digestHighlights,
  digestPeriod,
  summarizeDigestRequestSchema,
  type CivicAI,
  type JobPayload,
} from '@nit/shared';
import type { Job, Queue } from 'bullmq';
import { CIVIC_AI } from '../ai/fake-civic-ai.js';
import { digestEmail, templateSummary } from '../digest/digest-texts.js';
import { MAIN_DB } from '../infra/infra.module.js';
import { JobProcessor } from '../jobs/job-processor.js';
import { MunicipalitiesRepository } from '../municipalities/municipalities.repository.js';

interface DigestResult {
  weekStart: string;
  /** The AI wrote the stored summary. */
  byAi: boolean;
  /** Managers emailed now. */
  emailed: number;
  /** Managers the email could not be sent to now. */
  notSent: number;
}

/**
 * Mondays at 08:00: the seven days before the moment the job was due, for every active
 * municipality, stored and emailed to its managers. The AI only words it; without it, or
 * when it fails, the backend's own sentences are used.
 *
 * Safe to run twice. Who was emailed is remembered per manager, so a later run emails
 * only those the first could not reach, and nobody twice. What the AI wrote is not
 * replaced by the backend's own sentences. A municipality the weekly run could not
 * finish gets its own job for the same week (`DIGEST_RETRY_JOB_OPTIONS`).
 */
@Processor(QUEUES.digest)
export class DigestProcessor extends JobProcessor<typeof QUEUES.digest> {
  constructor(
    @Inject(MAIN_DB) private readonly mainDb: MainDb,
    @Inject(TenantDbProvider) private readonly tenants: TenantDbProvider,
    @Inject(MunicipalitiesRepository) private readonly municipalities: MunicipalitiesRepository,
    @Inject(CIVIC_AI) private readonly ai: CivicAI,
    @Inject(Mailer) private readonly mailer: Mailer,
    @InjectQueue(QUEUES.digest) private readonly queue: Queue,
  ) {
    super(QUEUES.digest);
  }

  async handle(payload: JobPayload<typeof QUEUES.digest>, job: Job): Promise<object> {
    // When it was due, not when it runs: a worker that was down on Monday morning still
    // writes Monday to Sunday. A job queued by hand was due when it was queued.
    const due = new Date(payload.dueAt ?? job.opts?.prevMillis ?? job.timestamp ?? Date.now());
    if (payload.municipalityId) {
      const result = await this.digestOf(payload.municipalityId, due);
      // Failing the job is what makes BullMQ try it again.
      if (result.notSent > 0) {
        throw new Error(`Digest of ${result.weekStart}: ${result.notSent} email(s) not sent`);
      }
      return result;
    }
    const unsent: string[] = [];
    const outcome = await this.municipalities.forEachActive(async (_db, id) => {
      const result = await this.digestOf(id, due);
      if (result.notSent > 0) unsent.push(id);
      return result;
    });
    const queuedAgain = [...unsent, ...outcome.failed];
    for (const municipalityId of queuedAgain) {
      await this.queue.add(
        QUEUES.digest,
        { municipalityId, dueAt: due.toISOString() },
        DIGEST_RETRY_JOB_OPTIONS,
      );
    }
    return {
      digests: outcome.results.length,
      failedMunicipalities: outcome.failed,
      queuedAgain,
    };
  }

  async digestOf(municipalityId: string, now = new Date()): Promise<DigestResult> {
    const db = await this.tenants.forMunicipality(municipalityId);
    const period = digestPeriod(now);
    const before = await findDigest(db, period.from);
    // What the AI wrote and not everyone has yet is sent as it is: asking again would cost
    // a call, and the managers would not all read the same text.
    const week =
      before?.byAi && before.emailedAt === null
        ? before
        : await this.write(db, municipalityId, period, before);
    const result = { weekStart: period.from, byAi: week.byAi, emailed: 0, notSent: 0 };
    if (week.emailedAt !== null) return result;

    for (const manager of await activeManagers(this.mainDb, municipalityId)) {
      if (week.emailedTo.includes(manager.accountId)) continue;
      try {
        await this.mailer.send(digestEmail(manager.email, week));
      } catch {
        // Counted here, tried again by the next run of this week.
        result.notSent += 1;
        continue;
      }
      // After the email left: a crash in between repeats one email, it never loses one.
      await markDigestSentTo(db, period.from, manager.accountId);
      result.emailed += 1;
    }
    if (result.notSent === 0) await markDigestEmailed(db, period.from);
    return result;
  }

  /** Computes the week and stores it, unless that would replace the AI's text by ours. */
  private async write(
    db: MunicipalityDb,
    municipalityId: string,
    period: { from: string; to: string },
    before: StoredDigest | null,
  ): Promise<StoredDigest> {
    // The fortnight up to the end of the period: the week, and the one it is compared with.
    const figures = digestFigures(
      await digestIssues(db, digestPeriod(new Date(period.from)).from),
      period,
    );
    // Parsed: the AI is sent the contract's fields and nothing else.
    const request = summarizeDigestRequestSchema.parse({ municipalityId, ...figures });
    const written = await this.ai.summarizeDigest(request).catch(() => null);
    if (!written) {
      return before?.byAi
        ? before
        : saveDigest(db, { figures, summary: templateSummary(figures), written: [] });
    }
    return saveDigest(db, {
      figures,
      summary: { ...templateSummary(figures), ...written.summary },
      written: Object.keys(written.summary),
      headline: written.headline,
      highlights: digestHighlights(written.highlights, figures),
    });
  }
}
