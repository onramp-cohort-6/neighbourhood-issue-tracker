import { StubEngine } from './adapters/stub-engine.js';
import { buildApp } from './app.js';
import { parseEnv, type Env } from './config/env.js';
import type { CivicEngine } from './ports/civic-engine.js';
import { contractRoutes } from './routes/contract-routes.js';

/** Open requests get this long to finish after a stop signal. */
const SHUTDOWN_GRACE_MS = 10_000;

let env: Env;
try {
  env = parseEnv();
} catch (error) {
  // Before the logger exists. The message names the variables and never their values.
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}

// AI_PROVIDER has one value so far; the model-backed engine joins it here.
const engine: CivicEngine = new StubEngine();
const app = buildApp(env, { contractRoutes: contractRoutes(engine) });

async function shutdown(signal: string): Promise<void> {
  app.log.info({ signal }, 'stopping: no new requests, finishing the open ones');
  const forced = setTimeout(() => process.exit(1), SHUTDOWN_GRACE_MS);
  forced.unref();
  await app.close();
  process.exit(0);
}

process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: env.AI_HOST, port: env.AI_PORT });
