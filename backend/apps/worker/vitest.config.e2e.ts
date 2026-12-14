import { defineConfig } from 'vitest/config';

// Runs the pipeline and the index sync against the real databases from docker-compose.
// Run `pnpm infra:up && pnpm db:migrate && pnpm db:seed` first.
export default defineConfig({
  test: {
    root: './',
    include: ['test/**/*.e2e-spec.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
