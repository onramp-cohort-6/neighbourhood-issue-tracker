import { readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { summarise, type RecordedResult } from './summary.js';

/** Writes eval/results/README.md from every result file next to it. See summary.ts. */
const RESULTS = join(dirname(fileURLToPath(import.meta.url)), '..', 'results');

const files = (await readdir(RESULTS)).filter((name) => name.endsWith('.json')).sort();
const results: RecordedResult[] = await Promise.all(
  files.map(async (file) => ({
    file,
    data: JSON.parse(await readFile(join(RESULTS, file), 'utf8')) as Record<string, unknown>,
  })),
);
await writeFile(join(RESULTS, 'README.md'), summarise(results));
console.log(`${results.length} results summarised in eval/results/README.md`);
