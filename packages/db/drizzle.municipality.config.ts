import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/municipality/schema.ts',
  out: './migrations/municipality',
});
