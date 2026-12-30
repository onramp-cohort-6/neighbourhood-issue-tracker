import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * FINDS CANDIDATE PHOTOS ON WIKIMEDIA COMMONS
 *
 *   tsx eval/runner/find-commons.ts                 every group
 *   tsx eval/runner/find-commons.ts garbage other   only these groups, kept with the rest
 *
 * `EVAL_PER_GROUP` changes how many photos a group gets (8), `EVAL_USER_AGENT` how the
 * client names itself.
 *
 * Commons is used because every file states its licence and author. For each query
 * below this downloads a few photos to eval/images/<group>/ and writes what it
 * found to eval/images/candidates.json. Nothing here is a label: a person looks at
 * the pictures and writes the dataset by hand (eval/datasets/README.md).
 */
const QUERIES: Record<string, string[]> = {
  pothole: ['pothole road', 'pothole street asphalt'],
  road_damage: ['cracked asphalt road damage', 'road subsidence damaged road surface'],
  streetlight: ['broken street light', 'damaged street lamp'],
  garbage: ['garbage street', 'illegal dumping'],
  water_leak: ['water main break street', 'burst water pipe road'],
  sewage: ['sewage overflow street', 'overflowing manhole'],
  sidewalk: ['damaged sidewalk', 'sidewalk cracked'],
  traffic_sign: ['damaged traffic sign', 'vandalized stop sign'],
  fallen_tree: ['fallen tree road', 'fallen tree street storm'],
  graffiti: ['graffiti wall street', 'graffiti vandalism public'],
  stray_animals: ['stray dogs street', 'stray dog city'],
  other: ['broken bench', 'vandalised bus shelter'],
  not_an_issue: ['selfie', 'living room', 'food plate', 'cat sleeping'],
  // Immediate danger to life, whatever the category: the cases the life-safety floor is for.
  critical: [
    'category:Sinkholes',
    'category:Downed power lines',
    'category:Flooded roads',
    'category:Flooded streets',
  ],
};
const PER_GROUP = Number(process.env.EVAL_PER_GROUP) || 8;
const WIDTH = 1280;

// Wikimedia asks automated clients to identify themselves.
const HEADERS = {
  'User-Agent':
    process.env.EVAL_USER_AGENT ??
    'NeighbourhoodIssueTrackerEval/0.1 (student project, evaluation dataset)',
};
const IMAGES = join(dirname(fileURLToPath(import.meta.url)), '..', 'images');

interface Candidate {
  group: string;
  image: string;
  title: string;
  page: string;
  imageUrl: string;
  imageSha256: string;
  licence: string;
  author: string;
}

const plain = (html: string | undefined) =>
  (html ?? '').replace(/<[^>]+>/g, '').trim() || 'unknown';
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** One request at a time, well spaced; when told to slow down, wait as long as asked. */
async function politeFetch(url: URL | string): Promise<Response> {
  for (let attempt = 1; ; attempt += 1) {
    await pause(1500);
    const response = await fetch(url, { headers: HEADERS });
    if (response.status !== 429 || attempt === 5) return response;
    const wait = Number(response.headers.get('retry-after')) || 30 * attempt;
    console.log(`  asked to slow down: waiting ${wait} s`);
    await pause(wait * 1000);
  }
}

/** A query is words to search for, or `category:<name>` for the files of one Commons category. */
async function search(query: string): Promise<any[]> {
  const url = new URL('https://commons.wikimedia.org/w/api.php');
  const source: Record<string, string> = query.startsWith('category:')
    ? {
        generator: 'categorymembers',
        gcmtitle: `Category:${query.slice('category:'.length)}`,
        gcmtype: 'file',
        gcmlimit: '50',
      }
    : {
        generator: 'search',
        gsrnamespace: '6',
        gsrlimit: '20',
        gsrsearch: `${query} filetype:bitmap`,
      };
  url.search = new URLSearchParams({
    action: 'query',
    format: 'json',
    ...source,
    prop: 'imageinfo',
    iiprop: 'url|extmetadata|mime|size',
    iiurlwidth: String(WIDTH),
  }).toString();
  const response = await politeFetch(url);
  if (!response.ok) throw new Error(`Commons search failed with status ${response.status}`);
  const json = (await response.json()) as any;
  // Commons reports some failures ("search is too busy") inside a 200 answer.
  if (json.error) throw new Error(`Commons search failed: ${json.error.code ?? 'unknown'}`);
  // Search results carry their rank; the files of a category are taken in the order given.
  return Object.values(json.query?.pages ?? {}).sort(
    (a: any, b: any) => (a.index ?? 0) - (b.index ?? 0),
  );
}

const only = process.argv.slice(2);
const CANDIDATES = join(IMAGES, 'candidates.json');
const previous: Candidate[] = JSON.parse(await readFile(CANDIDATES, 'utf8').catch(() => '[]'));
// Groups that are searched again replace their earlier candidates; the others are kept.
const candidates = previous.filter((item) => only.length > 0 && !only.includes(item.group));
for (const [group, queries] of Object.entries(QUERIES)) {
  if (only.length > 0 && !only.includes(group)) continue;
  const seen = new Set<number>();
  const perQuery = Math.ceil(PER_GROUP / queries.length);
  for (const query of queries) {
    let taken = 0;
    for (const page of await search(query)) {
      const info = page.imageinfo?.[0];
      if (taken >= perQuery || seen.has(page.pageid)) continue;
      if (info?.mime !== 'image/jpeg' || info.width < 800 || !info.thumburl) continue;
      const image = join(group, `${page.pageid}.jpg`);
      // A photo already on disk is kept, so an interrupted run can be resumed.
      let bytes = await readFile(join(IMAGES, image)).catch(() => null);
      if (!bytes) {
        const response = await politeFetch(info.thumburl);
        if (!response.ok) continue;
        bytes = Buffer.from(await response.arrayBuffer());
        await mkdir(join(IMAGES, group), { recursive: true });
        await writeFile(join(IMAGES, image), bytes);
      }
      candidates.push({
        group,
        image,
        title: page.title,
        page: info.descriptionurl,
        imageUrl: info.thumburl,
        imageSha256: createHash('sha256').update(bytes).digest('hex'),
        licence: plain(info.extmetadata?.LicenseShortName?.value),
        author: plain(info.extmetadata?.Artist?.value).slice(0, 120),
      });
      seen.add(page.pageid);
      taken += 1;
    }
  }
  console.log(`${group}: ${seen.size} photos`);
}
await writeFile(CANDIDATES, `${JSON.stringify(candidates, null, 2)}\n`);
console.log(`${candidates.length} candidates written to eval/images/candidates.json`);
