#!/usr/bin/env node
/**
 * Checks docker-compose.prod.yml as Docker reads it, with the example files as settings.
 * It starts nothing: `docker compose config` only resolves the file.
 *
 *   node scripts/check-prod-compose.mjs        (from backend/; needs Docker Compose 2.24+)
 *
 * What it holds the file to is the link between the worker and the AI service: every
 * setting the AI service needs reaches it, the model key reaches nothing else, and the
 * worker starts after the AI service is healthy and stops only after a report is done.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const backend = fileURLToPath(new URL('..', import.meta.url));
const example = readFileSync(join(backend, '.env.production.example'), 'utf8');
const aiExampleName = '.env.ai.production.example';

const failures = [];
const check = (name, ok, seen) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || seen === undefined ? '' : `: ${seen}`}`);
  if (!ok) failures.push(name);
};

/** The settings of an example file, without comments. */
const settingsOf = (text) =>
  Object.fromEntries(
    text
      .split('\n')
      .filter((line) => /^[A-Z0-9_]+=/.test(line))
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );

/** `1m15s`, `30s` or a number of nanoseconds, in seconds. */
function seconds(duration) {
  if (typeof duration === 'number') return duration / 1e9;
  const parts = [...String(duration).matchAll(/(\d+(?:\.\d+)?)(h|m|s)/g)];
  const unitSeconds = { h: 3600, m: 60, s: 1 };
  return parts.reduce((sum, [, value, unit]) => sum + Number(value) * unitSeconds[unit], 0);
}

// A copy in a temporary folder, with the two settings files a server would have. The key
// is a made-up word: the check is about where it goes, not what it is.
const folder = mkdtempSync(join(tmpdir(), 'nit-compose-'));
let config;
try {
  copyFileSync(join(backend, 'docker-compose.prod.yml'), join(folder, 'docker-compose.prod.yml'));
  writeFileSync(
    join(folder, '.env.production'),
    `${example}\nOPENROUTER_EMBEDDING_MODEL=vendor/embedder\nAI_LOG_LEVEL=debug\n`,
  );
  let aiExample = '';
  try {
    aiExample = readFileSync(join(backend, aiExampleName), 'utf8');
  } catch {
    // Reported by the check below.
  }
  check(
    `${aiExampleName} exists and names OPENROUTER_API_KEY`,
    'OPENROUTER_API_KEY' in settingsOf(aiExample),
  );
  writeFileSync(join(folder, '.env.ai.production'), 'OPENROUTER_API_KEY=made-up-key\n');
  config = JSON.parse(
    execFileSync(
      'docker',
      [
        'compose',
        '-f',
        'docker-compose.prod.yml',
        '--env-file',
        '.env.production',
        'config',
        '--format',
        'json',
      ],
      { cwd: folder, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME } },
    ),
  );
} finally {
  rmSync(folder, { recursive: true, force: true });
}

const { ai, worker, ...others } = config.services;
const settings = settingsOf(example);

// 1. Every setting the AI service needs reaches it.
check(
  'the embedding model reaches the AI service',
  ai.environment.OPENROUTER_EMBEDDING_MODEL === 'vendor/embedder',
  ai.environment.OPENROUTER_EMBEDDING_MODEL,
);
check(
  'the AI service may work on 12 requests at once (one worker can have ten open)',
  ai.environment.AI_MAX_CONCURRENT_REQUESTS === '12',
  ai.environment.AI_MAX_CONCURRENT_REQUESTS,
);
check('AI_LOG_LEVEL sets the log level of the AI service', ai.environment.LOG_LEVEL === 'debug');
check(
  'photos are downloaded from the API inside the network, and the worker links to it there',
  ai.environment.PHOTO_ALLOWED_ORIGINS === 'http://api:3000' &&
    worker.environment.CIVIC_AI_PHOTO_BASE_URL === 'http://api:3000',
);

// 2. The example file says what was measured and names what the compose file sets.
check(
  'the example sets OPENROUTER_REASONING_EFFORT=low',
  settings.OPENROUTER_REASONING_EFFORT === 'low',
  settings.OPENROUTER_REASONING_EFFORT,
);
check(
  'the example sets AI_MAX_CONCURRENT_REQUESTS=12 and leaves the embedding model to choose',
  settings.AI_MAX_CONCURRENT_REQUESTS === '12' && settings.OPENROUTER_EMBEDDING_MODEL === '',
);
for (const name of ['CIVIC_AI_PHOTO_BASE_URL', 'AI_LOG_LEVEL']) {
  check(`the example names ${name}`, example.includes(name));
}
check(
  'the example says photos are downloaded from http://api:3000',
  example.includes('http://api:3000'),
);

// 3. The model key reaches the AI service and nothing else.
check('the key reaches the AI service', ai.environment.OPENROUTER_API_KEY === 'made-up-key');
check('the main example file has no OPENROUTER_API_KEY', !('OPENROUTER_API_KEY' in settings));
for (const [name, service] of Object.entries({ worker, ...others })) {
  const environment = service.environment ?? {};
  check(
    `the key does not reach ${name}`,
    !('OPENROUTER_API_KEY' in environment) && !Object.values(environment).includes('made-up-key'),
  );
}

// 4. Start and stop.
check(
  'the AI service has a health check',
  Array.isArray(ai.healthcheck?.test),
  JSON.stringify(ai.healthcheck),
);
const waitsFor = worker.depends_on?.ai;
check(
  'the worker waits for the AI service to be healthy, and still starts when it is not',
  waitsFor?.condition === 'service_healthy' && waitsFor?.required === false,
  JSON.stringify(waitsFor),
);
const grace = seconds(worker.stop_grace_period);
check(
  'a stopping worker is given the time of a whole report (three calls of up to 20 s)',
  grace > 60,
  `${grace} s`,
);

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('\ndocker-compose.prod.yml: all checks passed');
