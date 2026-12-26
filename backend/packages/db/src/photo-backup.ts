import {
  GetObjectCommand,
  NoSuchKey,
  PutObjectCommand,
  paginateListObjectsV2,
} from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { mkdir, readFile, readdir, rename, stat, utimes, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { STORED_PATH_PATTERN, contentTypeOfPath, photoPathOf } from './photo-bucket.js';

/**
 * PHOTO BACKUP
 *
 * Copies the bucket to a folder and back, through the S3 API, so it works the same with
 * RustFS and with a provider's storage. Only what is missing or changed is copied. Nothing
 * is ever deleted: after a restore the worker's daily cleanup removes photos nothing uses.
 */
export interface CopyResult {
  copied: number;
  unchanged: number;
}

/** Copied at the same time. Each photo is at most a few MB, so this stays small in memory. */
const PARALLEL = 8;

/** Only keys the API hands out: a key can then never point outside the folder. */
function isPhotoKey(key: string): boolean {
  return STORED_PATH_PATTERN.test(photoPathOf(key));
}

export async function exportPhotos(
  client: S3Client,
  bucket: string,
  folder: string,
): Promise<CopyResult> {
  const objects = await listPhotos(client, bucket);
  return copyEach([...objects], async ([key, object]) => {
    const file = join(folder, ...key.split('/'));
    // The copy carries the photo's own time. A photo is overwritten once, when the worker
    // resizes it, and then its time differs. This never compares the clocks of two machines.
    const saved = await stat(file).catch(() => null);
    if (saved && saved.size === object.size && Math.round(saved.mtimeMs) === object.modifiedMs)
      return false;

    const answer = await client
      .send(new GetObjectCommand({ Bucket: bucket, Key: key }))
      .catch((error: unknown) => {
        // Deleted since the listing, by the cleanup of unused photos.
        if (error instanceof NoSuchKey) return null;
        throw error;
      });
    if (!answer) return false;
    await mkdir(dirname(file), { recursive: true });
    // Written beside it and renamed, so a stopped backup never leaves half a photo.
    await writeFile(`${file}.partial`, await answer.Body!.transformToByteArray());
    const modified = new Date(object.modifiedMs);
    await utimes(`${file}.partial`, modified, modified);
    await rename(`${file}.partial`, file);
    return true;
  });
}

export async function importPhotos(
  client: S3Client,
  bucket: string,
  folder: string,
): Promise<CopyResult> {
  const objects = await listPhotos(client, bucket);
  const files = await readdir(folder, { recursive: true, withFileTypes: true });
  const keys = files
    .filter((entry) => entry.isFile())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .filter(isPhotoKey);
  return copyEach(keys, async (key) => {
    // A photo still in the bucket is never older than its copy, so it is kept.
    if (objects.has(key)) return false;
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: await readFile(join(folder, ...key.split('/'))),
        ContentType: contentTypeOfPath(key),
      }),
    );
    return true;
  });
}

async function listPhotos(client: S3Client, bucket: string) {
  const found = new Map<string, { size: number; modifiedMs: number }>();
  for await (const page of paginateListObjectsV2({ client }, { Bucket: bucket })) {
    for (const { Key, Size, LastModified } of page.Contents ?? []) {
      if (!Key || !isPhotoKey(Key)) continue;
      found.set(Key, { size: Size ?? 0, modifiedMs: LastModified?.getTime() ?? 0 });
    }
  }
  return found;
}

async function copyEach<T>(
  items: readonly T[],
  copy: (item: T) => Promise<boolean>,
): Promise<CopyResult> {
  const result: CopyResult = { copied: 0, unchanged: 0 };
  for (let start = 0; start < items.length; start += PARALLEL) {
    const done = await Promise.all(items.slice(start, start + PARALLEL).map(copy));
    for (const copied of done) result[copied ? 'copied' : 'unchanged'] += 1;
  }
  return result;
}
