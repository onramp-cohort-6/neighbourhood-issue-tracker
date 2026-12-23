import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, mainSchema, type MainDb } from '@nit/db';
import { PUBLIC_STATUSES } from '@nit/shared';
import { MAIN_DB } from '../../infra/database/database.module.js';

const { issueIndex, report } = mainSchema;

@Injectable()
export class SupportRepository {
  constructor(@Inject(MAIN_DB) private readonly db: MainDb) {}

  /** The municipality of an issue the public may see, from the issue index. */
  async municipalityOf(issueId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ municipalityId: issueIndex.municipalityId })
      .from(issueIndex)
      .where(and(eq(issueIndex.issueId, issueId), inArray(issueIndex.status, [...PUBLIC_STATUSES])))
      .limit(1);
    return row?.municipalityId ?? null;
  }

  /** Whether this device sent a report that became, or was added to, the issue. */
  async reportedBy(deviceKey: string, issueId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: report.id })
      .from(report)
      .where(and(eq(report.deviceKey, deviceKey), eq(report.issueId, issueId)))
      .limit(1);
    return row !== undefined;
  }
}
