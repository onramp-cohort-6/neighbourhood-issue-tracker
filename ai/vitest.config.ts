import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts', 'test/**/*.spec.ts', 'eval/**/*.spec.ts', 'tools/**/*.spec.mjs'],
    // The first test of a file pays for loading Fastify and the contract package. On a
    // busy machine that alone passed the 5 s default and failed tests that were correct.
    testTimeout: 20_000,
  },
});
