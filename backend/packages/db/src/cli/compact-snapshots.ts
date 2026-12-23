import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Stores the snapshots drizzle-kit has just generated on one line each.
 *
 * A snapshot is the whole schema as JSON, about a thousand lines, written again for
 * every migration. Nobody reviews it: what a migration does is its SQL file. On one
 * line, a schema change shows up in a pull request as the SQL it is.
 *
 * Only new files are touched (the ones git does not track yet), so snapshots already
 * on `main` keep their history. drizzle-kit reads either form.
 */
const migrations = fileURLToPath(new URL('../../migrations', import.meta.url));

const untracked = execFileSync(
  'git',
  ['ls-files', '--others', '--exclude-standard', '--full-name', '--', migrations],
  { encoding: 'utf8' },
)
  .split('\n')
  .filter((path) => /\/meta\/\d+_snapshot\.json$/.test(path));

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();

for (const path of untracked) {
  const file = `${root}/${path}`;
  writeFileSync(file, `${JSON.stringify(JSON.parse(readFileSync(file, 'utf8')))}\n`);
  console.log(`compacted ${path}`);
}
