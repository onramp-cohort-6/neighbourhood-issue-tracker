import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * Loads the repo-root `.env` (the folder holding pnpm-workspace.yaml), wherever the
 * process was started from. Variables already set in the environment win, so
 * production and CI are unaffected.
 */
export function loadRootEnv(startDir: string = process.cwd()): void {
  let dir = startDir;
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) {
      const file = join(dir, '.env');
      if (existsSync(file)) process.loadEnvFile(file);
      return;
    }
    const parent = dirname(dir);
    if (parent === dir) return;
    dir = parent;
  }
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}
