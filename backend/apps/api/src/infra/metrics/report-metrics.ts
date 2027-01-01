import { Inject, Injectable } from '@nestjs/common';
import { countReportsGivenUp, type MainDb } from '@nit/db';
import { Gauge } from '@prometheus-io/client';
import { MAIN_DB } from '../database/database.module.js';
import { HttpMetrics } from './http-metrics.js';

/** Reports the worker gave up on: each one is a resident's report nobody will see. */
@Injectable()
export class ReportMetrics {
  private readonly givenUp: Gauge;

  constructor(
    @Inject(MAIN_DB) private readonly mainDb: MainDb,
    @Inject(HttpMetrics) http: HttpMetrics,
  ) {
    this.givenUp = new Gauge({
      name: 'reports_given_up',
      help: 'Reports still waiting after their last attempt to become an issue. Above 0: look at `report.last_error`.',
      registers: [http.registry],
    });
  }

  /** Counts them now. Called before each scrape; never throws. */
  async refresh(): Promise<void> {
    try {
      this.givenUp.set(await countReportsGivenUp(this.mainDb));
    } catch {
      // Left out of this scrape: an old number would read as "all is well".
      this.givenUp.remove();
    }
  }
}
