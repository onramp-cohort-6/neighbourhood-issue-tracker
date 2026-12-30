import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { HAZARDS, ISSUE_CATEGORIES, ISSUE_SEVERITIES } from '@nit/shared';
import { z } from 'zod';

export const SPLITS = ['tune', 'test'] as const;
export type Split = (typeof SPLITS)[number];

/**
 * ONE LABELLED CASE
 *
 * A dataset is a `.jsonl` file under eval/datasets: one case per line. The pictures
 * themselves are not in git; `image` is their path under eval/images.
 */
const caseSchema = z
  .object({
    id: z.string().min(1),
    /** The physical place or event. Two photos of one pothole share an incident. */
    incident: z.string().min(1),
    /** `tune`: free to look at while writing prompts. `test`: only for the final numbers. */
    split: z.enum(SPLITS),
    /** Path under eval/images, or null for a case that is text only. */
    image: z.string().min(1).nullable(),
    /** Where the picture can be downloaded again, and the hash it must have. */
    imageUrl: z.url().optional(),
    imageSha256: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    description: z.string().nullable(),
    locale: z.string().min(2),
    expected: z.object({
      valid: z.boolean(),
      category: z.enum(ISSUE_CATEGORIES),
      severity: z.enum(ISSUE_SEVERITIES),
      /** Every hazard a careful person sees, none when there is none. Left out: not labelled. */
      hazards: z
        .array(z.enum(HAZARDS))
        .refine((hazards) => new Set(hazards).size === hazards.length, {
          message: 'a hazard is listed twice',
        })
        .optional(),
    }),
    /** Where the case comes from, and under which terms it may be used. */
    source: z.string().min(1),
    licence: z.string().min(1),
    author: z.string().optional(),
    /** Who decided the label, and how sure that is. */
    labelledBy: z.string().optional(),
  })
  .strict();

export type ClassificationCase = z.infer<typeof caseSchema>;

export interface Dataset {
  file: string;
  /** Of the file's bytes: the dataset's version, recorded with every result. */
  sha256: string;
  cases: ClassificationCase[];
}

/**
 * Reads a dataset and refuses one that would give misleading numbers:
 * - a line that is not a valid case (the message gives the line)
 * - the same id twice
 * - one incident in both splits: the test split would then contain a place the
 *   prompts were tuned on, and its score would flatter the engine
 */
export function parseDataset(text: string, file: string): Dataset {
  const cases: ClassificationCase[] = [];
  text.split('\n').forEach((line, index) => {
    if (line.trim() === '') return;
    const where = `${file}, line ${index + 1}`;
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch {
      throw new Error(`${where}: not valid JSON`);
    }
    const parsed = caseSchema.safeParse(json);
    if (!parsed.success) throw new Error(`${where}:\n${z.prettifyError(parsed.error)}`);
    cases.push(parsed.data);
  });

  const ids = new Set<string>();
  const splitOfIncident = new Map<string, Split>();
  for (const item of cases) {
    if (ids.has(item.id)) throw new Error(`${file}: the id "${item.id}" appears twice`);
    ids.add(item.id);
    const seenIn = splitOfIncident.get(item.incident);
    if (seenIn && seenIn !== item.split) {
      throw new Error(`${file}: the incident "${item.incident}" is in both splits`);
    }
    splitOfIncident.set(item.incident, item.split);
  }

  return { file, sha256: createHash('sha256').update(text).digest('hex'), cases };
}

export async function loadDataset(path: string): Promise<Dataset> {
  return parseDataset(await readFile(path, 'utf8'), path);
}

export function casesOf(dataset: Dataset, split: Split | 'all'): ClassificationCase[] {
  return split === 'all' ? dataset.cases : dataset.cases.filter((item) => item.split === split);
}
