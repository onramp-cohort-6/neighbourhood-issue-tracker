import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * Loads the repo-root `.env` (the folder holding pnpm-workspace.yaml), wherever the
 * process was started from. Variables already set in the environment win, so
 * production and CI are unaffected.
 */
export function loadRootEnv(startDir: string = process.cwd()): void {
  const root = workspaceRoot(startDir);
  if (root === null) return;
  const file = join(root, '.env');
  if (existsSync(file)) process.loadEnvFile(file);
}

/** The backend folder (the one holding pnpm-workspace.yaml), or null outside the repo. */
export function workspaceRoot(startDir: string = process.cwd()): string | null {
  let dir = startDir;
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}
