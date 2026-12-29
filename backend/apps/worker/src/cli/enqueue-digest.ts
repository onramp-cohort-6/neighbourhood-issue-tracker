/**
 * enqueue-digest.js: queues the weekly digest now, for one municipality or (without an
 * argument) for every active one. The running worker computes, stores and emails it.
 *
 *   pnpm --filter @nit/worker run digest mun_demo
 */
import { loadRootEnv, requireEnv } from '@nit/db';
import { DEFAULT_JOB_OPTIONS, JOB_PAYLOADS, QUEUES, redisConnection } from '@nit/shared';
import { Queue } from 'bullmq';

loadRootEnv();
const queue = new Queue(QUEUES.digest, { connection: redisConnection(requireEnv('REDIS_URL')) });
try {
  const data = JOB_PAYLOADS[QUEUES.digest].parse({ municipalityId: process.argv[2] });
  const job = await queue.add(QUEUES.digest, data, DEFAULT_JOB_OPTIONS);
  console.log(`Digest queued (job ${job.id}) for ${data.municipalityId ?? 'every municipality'}`);
} finally {
  await queue.close();
}
