import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDataset } from './dataset.js';

/**
 * GETS A DATASET'S PICTURES
 *
 *   pnpm eval:images [eval/datasets/<file>.jsonl]
 *
 * Pictures are not in git. Each case that has one records where it can be downloaded
 * and the hash it must have; this fetches the missing ones into eval/images/ and
 * checks every hash, so two people evaluating get exactly the same pictures.
 */
const AI_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HEADERS = {
  'User-Agent': 'NeighbourhoodIssueTrackerEval/0.1 (student project, evaluation dataset)',
};
const file = process.argv[2] ?? join('eval', 'datasets', 'classification-photos-v1.jsonl');

const { cases } = await loadDataset(join(AI_ROOT, file));
let fetched = 0;
const problems: string[] = [];
for (const item of cases) {
  if (!item.image) continue;
  const path = join(AI_ROOT, 'eval', 'images', item.image);
  let bytes = await readFile(path).catch(() => null);
  if (!bytes) {
    if (!item.imageUrl) {
      problems.push(`${item.id}: no picture on disk and no imageUrl`);
      continue;
    }
    // One at a time and unhurried: the host limits automated clients.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const response = await fetch(item.imageUrl, { headers: HEADERS });
    if (!response.ok) {
      problems.push(`${item.id}: download failed with status ${response.status}`);
      continue;
    }
    bytes = Buffer.from(await response.arrayBuffer());
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
    fetched += 1;
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (item.imageSha256 && sha256 !== item.imageSha256) {
    problems.push(`${item.id}: the picture on disk is not the one that was labelled`);
  }
}
console.log(`${cases.filter((item) => item.image).length} pictures, ${fetched} downloaded`);
if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
