import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  TenantDbProvider,
  eq,
  mainSchema,
  withoutQueryParameters,
  type MainDb,
  type MunicipalityDb,
} from '@nit/db';
import { MAIN_DB } from '../infra/infra.module.js';

const { municipality } = mainSchema;

/** What a run over every municipality did: the IDs whose work failed are listed. */
export interface EachResult<T> {
  results: { municipalityId: string; value: T }[];
  failed: string[];
}

/**
 * The municipalities the worker's sweeps go through. One municipality whose database
 * is down must not stop the work for all the others, so each runs on its own: a
 * failure is logged and listed, and the next municipality carries on.
 */
@Injectable()
export class MunicipalitiesRepository {
  private readonly logger = new Logger('Municipalities');

  constructor(
    @Inject(MAIN_DB) private readonly mainDb: MainDb,
    @Inject(TenantDbProvider) private readonly tenants: TenantDbProvider,
  ) {}

  async activeIds(): Promise<string[]> {
    const rows = await this.mainDb
      .select({ id: municipality.id })
      .from(municipality)
      .where(eq(municipality.status, 'active'));
    return rows.map((row) => row.id);
  }

  async forEachActive<T>(
    work: (db: MunicipalityDb, municipalityId: string) => Promise<T>,
  ): Promise<EachResult<T>> {
    const outcome: EachResult<T> = { results: [], failed: [] };
    for (const municipalityId of await this.activeIds()) {
      try {
        const db = await this.tenants.forMunicipality(municipalityId);
        outcome.results.push({ municipalityId, value: await work(db, municipalityId) });
      } catch (thrown) {
        outcome.failed.push(municipalityId);
        // A failed query would otherwise put a resident's words in the log.
        const error = withoutQueryParameters(thrown);
        this.logger.warn(
          `${municipalityId}: skipped, ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return outcome;
  }
}
