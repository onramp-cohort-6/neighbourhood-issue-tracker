import { defineConfig } from 'vitest/config';

// End-to-end tests run against the real PostgreSQL, Redis and RustFS from docker-compose.
// Run `pnpm infra:up && pnpm db:migrate && pnpm db:seed` first.
export default defineConfig({
  test: {
    root: './',
    include: ['test/**/*.e2e-spec.ts'],
    fileParallelism: false,
    testTimeout: 20_000,
    // Some suites create a municipality first. That creates a database: about a second, but
    // more than 30 on a computer whose disk is busy.
    hookTimeout: 90_000,
  },
});
