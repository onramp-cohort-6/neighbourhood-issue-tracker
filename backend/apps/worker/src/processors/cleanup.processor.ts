import { Processor } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import {
  TenantDbProvider,
  and,
  deletePublishedOutbox,
  eq,
  lt,
  mainSchema,
  or,
  isNotNull,
  type MainDb,
} from '@nit/db';
import { QUEUES, RETENTION_DAYS } from '@nit/shared';
import { MAIN_DB } from '../infra/infra.module.js';
import { JobProcessor } from '../jobs/job-processor.js';

const { authSession, municipality } = mainSchema;

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

/** Daily: deletes published outbox rows and dead sign-in sessions. */
@Processor(QUEUES.cleanup)
export class CleanupProcessor extends JobProcessor<typeof QUEUES.cleanup> {
  constructor(
    @Inject(MAIN_DB) private readonly mainDb: MainDb,
    @Inject(TenantDbProvider) private readonly tenants: TenantDbProvider,
  ) {
    super(QUEUES.cleanup);
  }

  protected async handle(): Promise<{ outboxRows: number; sessions: number }> {
    const active = await this.mainDb
      .select({ id: municipality.id })
      .from(municipality)
      .where(eq(municipality.status, 'active'));

    let outboxRows = 0;
    for (const { id } of active) {
      const tenantDb = await this.tenants.forMunicipality(id);
      outboxRows += await deletePublishedOutbox(tenantDb, daysAgo(RETENTION_DAYS.outbox));
    }

    const cutoff = daysAgo(RETENTION_DAYS.sessions);
    const sessions = await this.mainDb
      .delete(authSession)
      .where(
        or(
          lt(authSession.expiresAt, cutoff),
          and(isNotNull(authSession.revokedAt), lt(authSession.revokedAt, cutoff)),
        ),
      );
    return { outboxRows, sessions: sessions.rowCount ?? 0 };
  }
}
