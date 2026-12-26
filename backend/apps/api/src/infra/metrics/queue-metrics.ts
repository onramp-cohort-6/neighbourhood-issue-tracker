import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { PROCESSED_QUEUES, redisConnection } from '@nit/shared';
import { Queue } from 'bullmq';
import { Gauge } from '@prometheus-io/client';
import { ENV, type Env } from '../../config/env.js';
import { HttpMetrics } from './http-metrics.js';

const STATES = ['waiting', 'active', 'delayed', 'failed'] as const;

/** With Redis down BullMQ waits for it to come back; a metrics read must not. */
const READ_TIMEOUT_MS = 2_000;

/** How many jobs wait, run or failed in each queue the worker processes. */
@Injectable()
export class QueueMetrics implements OnApplicationShutdown {
  private readonly queues: Queue[];
  private readonly jobs: Gauge<'queue' | 'state'>;
  private readonly up: Gauge;

  constructor(@Inject(ENV) env: Env, @Inject(HttpMetrics) http: HttpMetrics) {
    const connection = redisConnection(env.REDIS_URL);
    this.queues = PROCESSED_QUEUES.map((name) => new Queue(name, { connection }));
    // Without a listener a lost connection would be thrown; `queue_metrics_up` reports it.
    for (const queue of this.queues) queue.on('error', () => undefined);
    this.jobs = new Gauge({
      name: 'queue_jobs',
      help: 'Jobs in each background queue, by state. Growing `waiting`: the worker is down or too slow.',
      labelNames: ['queue', 'state'],
      registers: [http.registry],
    });
    this.up = new Gauge({
      name: 'queue_metrics_up',
      help: '1 when the queues could be read; 0 when Redis did not answer.',
      registers: [http.registry],
    });
  }

  /** Reads the queues now. Called before each scrape; never throws. */
  async refresh(): Promise<void> {
    this.jobs.reset();
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Redis did not answer')), READ_TIMEOUT_MS);
      });
      const counts = await Promise.race([
        Promise.all(this.queues.map((queue) => queue.getJobCounts(...STATES))),
        timeout,
      ]);
      counts.forEach((count, index) => {
        for (const state of STATES) {
          this.jobs.set({ queue: this.queues[index]!.name, state }, count[state] ?? 0);
        }
      });
      this.up.set(1);
    } catch {
      this.up.set(0);
    } finally {
      clearTimeout(timer);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.all(this.queues.map((queue) => queue.close()));
  }
}
