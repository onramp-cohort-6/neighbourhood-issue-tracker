import { DailyBudget } from './adapters/daily-budget.js';
import { ModelEngine } from './adapters/model-engine.js';
import { OpenRouterProvider } from './adapters/openrouter-provider.js';
import { httpPhotoLoader } from './adapters/photo-loader.js';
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

const stub = new StubEngine();
const engine: CivicEngine =
  env.AI_PROVIDER === 'stub'
    ? stub
    : new ModelEngine({
        llm: new OpenRouterProvider({
          // parseEnv has checked that both are set for this provider.
          apiKey: env.OPENROUTER_API_KEY as string,
          model: env.OPENROUTER_MODEL as string,
          reasoningEffort: env.OPENROUTER_REASONING_EFFORT,
          budget: new DailyBudget(env.AI_DAILY_BUDGET_USD),
          log: (call) => app.log.info(call, 'model call'),
        }),
        loadPhotos: httpPhotoLoader({
          allowedOrigins: env.PHOTO_ALLOWED_ORIGINS,
          maxBytes: env.PHOTO_MAX_BYTES,
          timeoutMs: env.PHOTO_FETCH_TIMEOUT_MS,
        }),
        deadlineMs: env.AI_REQUEST_DEADLINE_MS,
        // Routing and translation keep the fixed rules until they get a model.
        fallback: stub,
      });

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
