import { Injectable } from '@nestjs/common';
import { Histogram, Registry, collectDefaultMetrics } from '@prometheus-io/client';

/** Request counts, errors and durations of this API process, plus its memory and CPU. */
@Injectable()
export class HttpMetrics {
  /** One registry per app, not the library's global one, so tests can run several apps. */
  readonly registry = new Registry();
  private readonly requests = new Histogram({
    name: 'http_request_duration_seconds',
    help: 'Duration of HTTP requests, by route pattern and status.',
    labelNames: ['method', 'route', 'status'],
    buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [this.registry],
  });

  constructor() {
    collectDefaultMetrics({ register: this.registry });
  }

  /** `route` must be the pattern (`/v1/issues/:issueId`): real paths would never repeat. */
  observe(method: string, route: string, status: number, seconds: number): void {
    this.requests.observe({ method, route, status }, seconds);
  }
}
