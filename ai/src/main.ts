import { CachingLlm } from './adapters/caching-llm.js';
import { CircuitBreakerLlm } from './adapters/circuit-breaker-llm.js';
import { CappedLlm } from './adapters/capped-llm.js';
import { ConcurrencyLimit } from './adapters/concurrency-limit.js';
import { DailyBudget } from './adapters/daily-budget.js';
import {
  KeywordCategorySuggester,
  ModelCategorySuggester,
} from './adapters/category-suggesters.js';
import { ModelDigestWriter } from './adapters/model-digest-writer.js';
import { ModelDuplicateMatcher } from './adapters/model-duplicate-matcher.js';
import {
  ModelResolutionVerifier,
  NoModelResolutionVerifier,
} from './adapters/model-resolution-verifier.js';
import { ModelEngine } from './adapters/model-engine.js';
import type { ModelWork } from './adapters/model-work.js';
import { OpenRouterEmbedder } from './adapters/openrouter-embedder.js';
import { OpenRouterProvider } from './adapters/openrouter-provider.js';
import { httpPhotoLoader } from './adapters/photo-loader.js';
import { StubEngine } from './adapters/stub-engine.js';
import { RuleDuplicateMatcher } from './adapters/rule-duplicate-matcher.js';
import { TemplateDigestWriter } from './adapters/template-digest-writer.js';
import { buildApp } from './app.js';
import { parseEnv, type Env } from './config/env.js';
import type { CivicEngine } from './ports/civic-engine.js';
import type { LlmProvider } from './ports/llm-provider.js';
import { contractRoutes } from './routes/contract-routes.js';
import { featureRoutes, type Features } from './routes/feature-routes.js';

/** Open requests get this long to finish after a stop signal. */
const SHUTDOWN_GRACE_MS = 10_000;
/** Five failures in a row and the provider is left alone for half a minute. */
const CIRCUIT_FAILURES_TO_OPEN = 5;
const CIRCUIT_COOLDOWN_MS = 30_000;

let env: Env;
try {
  env = parseEnv();
} catch (error) {
  // Before the logger exists. The message names the variables and never their values.
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}

/** One spending limit for the day, whatever kind of model the money goes to. */
const budget = new DailyBudget(env.AI_DAILY_BUDGET_USD);
/** The most of it that suggestions may spend: the rest is kept for analysing reports. */
const SUGGESTIONS_SHARE_OF_BUDGET = 0.25;

/**
 * The model, wrapped from the inside out: the provider itself; a circuit breaker that
 * stops calling it while it is down; and, outermost, the reuse of answers already
 * given, which therefore still works during an outage.
 */
function modelProvider(): LlmProvider {
  const provider = new OpenRouterProvider({
    // parseEnv has checked that both are set for this provider.
    apiKey: env.OPENROUTER_API_KEY as string,
    model: env.OPENROUTER_MODEL as string,
    reasoningEffort: env.OPENROUTER_REASONING_EFFORT,
    budget,
    log: (call) => app.log.info(call, 'model call'),
  });
  const guarded = new CircuitBreakerLlm(provider, {
    failuresToOpen: CIRCUIT_FAILURES_TO_OPEN,
    cooldownMs: CIRCUIT_COOLDOWN_MS,
    onChange: (state) => app.log.warn({ state }, 'model provider circuit'),
  });
  if (env.AI_CACHE_TTL_SECONDS === 0) return guarded;
  return new CachingLlm(guarded, {
    ttlMs: env.AI_CACHE_TTL_SECONDS * 1000,
    onReuse: (entry) => app.log.info(entry, 'model answer reused'),
  });
}

/** One model, one budget and one limit on work at once, shared by everything that asks a model. */
const model: ModelWork | null =
  env.AI_PROVIDER === 'stub'
    ? null
    : {
        llm: modelProvider(),
        deadlineMs: env.AI_REQUEST_DEADLINE_MS,
        maxOutputTokens: env.AI_MAX_OUTPUT_TOKENS,
        limit: new ConcurrencyLimit(env.AI_MAX_CONCURRENT_REQUESTS),
      };

const loadPhotos = httpPhotoLoader({
  allowedOrigins: env.PHOTO_ALLOWED_ORIGINS,
  maxBytes: env.PHOTO_MAX_BYTES,
  timeoutMs: env.PHOTO_FETCH_TIMEOUT_MS,
  ...(env.PHOTO_REUSE_SECONDS > 0 && {
    reuse: { ttlMs: env.PHOTO_REUSE_SECONDS * 1000, maxBytes: env.PHOTO_REUSE_MAX_BYTES },
  }),
});

const engine: CivicEngine = model
  ? new ModelEngine({
      ...model,
      loadPhotos,
      ...(env.OPENROUTER_EMBEDDING_MODEL && {
        embedder: new OpenRouterEmbedder({
          apiKey: env.OPENROUTER_API_KEY as string,
          model: env.OPENROUTER_EMBEDDING_MODEL,
          dimensions: env.EMBEDDING_DIMENSIONS,
          budget,
          log: (call) => app.log.info(call, 'embedding call'),
        }),
        onEmbeddingSkipped: (reason) =>
          app.log.warn({ reason }, 'analysis answered without a vector'),
      }),
    })
  : new StubEngine(env.AI_STUB_CHECK_PHOTOS ? loadPhotos : undefined);

/** The endpoints beyond contract v1 that are switched on. */
const features: Features = {
  ...(env.FEATURE_SUMMARIZE_DIGEST && {
    digest: model
      ? new ModelDigestWriter({
          ...model,
          onUngrounded: (count) =>
            app.log.warn({ count }, 'digest refused: it contains numbers that were not supplied'),
        })
      : new TemplateDigestWriter(),
  }),
  ...(env.FEATURE_MATCH_DUPLICATE && {
    duplicates: model
      ? new ModelDuplicateMatcher({
          ...model,
          loadPhotos,
          similarityFloor: env.DUPLICATE_SIMILARITY_FLOOR,
        })
      : new RuleDuplicateMatcher({ similarityFloor: env.DUPLICATE_SIMILARITY_FLOOR }),
  }),
  ...(env.FEATURE_VERIFY_RESOLUTION && {
    resolutions: model
      ? new ModelResolutionVerifier({ ...model, loadPhotos })
      : new NoModelResolutionVerifier(),
  }),
  ...(env.FEATURE_SUGGEST_CATEGORY && {
    suggestions: model
      ? new ModelCategorySuggester({
          ...model,
          llm: new CappedLlm(
            model.llm,
            new DailyBudget(env.AI_DAILY_BUDGET_USD * SUGGESTIONS_SHARE_OF_BUDGET),
          ),
        })
      : new KeywordCategorySuggester(),
  }),
};

const app = buildApp(env, {
  contractRoutes: contractRoutes(engine),
  featureRoutes: featureRoutes(features),
});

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
