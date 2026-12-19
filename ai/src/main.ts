import { buildApp } from './app.js';
import { parseEnv, type Env } from './config/env.js';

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

const app = buildApp(env);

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
