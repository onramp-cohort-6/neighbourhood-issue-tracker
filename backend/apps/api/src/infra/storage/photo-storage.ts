import { Inject, Injectable } from '@nestjs/common';
import { newId, workspaceRoot, type StoredPhoto } from '@nit/db';
import type { PhotoContentType } from '@nit/shared';
import { createReadStream, type ReadStream } from 'node:fs';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { ENV, type Env } from '../../config/env.js';
import { extensionOf } from './image-type.js';

export type PhotoFolder = 'reports' | 'resolutions';

/** Paths the storage hands out: `reports/2026/12/med_….jpg`. Anything else is refused. */
export const STORED_PATH_PATTERN =
  /^(reports|resolutions)\/\d{4}\/\d{2}\/med_[0-9a-z]{26}\.(jpg|png|webp)$/;

/**
 * Photos on the server's disk, paths in the database (decided December 8). Callers
 * only see this class, so moving to S3 or R2 later replaces this file, nothing else.
 */
@Injectable()
export class PhotoStorage {
  private readonly root: string;

  constructor(@Inject(ENV) env: Env) {
    // Relative paths are relative to the backend folder, wherever the process starts.
    this.root = isAbsolute(env.STORAGE_DIR)
      ? env.STORAGE_DIR
      : resolve(workspaceRoot() ?? process.cwd(), env.STORAGE_DIR);
  }

  async save(
    folder: PhotoFolder,
    photo: { bytes: Buffer; contentType: PhotoContentType },
    now = new Date(),
  ): Promise<StoredPhoto> {
    const month = String(now.getUTCMonth() + 1).padStart(2, '0');
    const path = `${folder}/${now.getUTCFullYear()}/${month}/${newId('media')}.${extensionOf(photo.contentType)}`;
    const target = join(this.root, path);
    await mkdir(dirname(target), { recursive: true });
    // `wx`: never overwrite an existing file.
    await writeFile(target, photo.bytes, { flag: 'wx' });
    return { path, contentType: photo.contentType, bytes: photo.bytes.length };
  }

  /** Deletes stored photos, e.g. when the record they belonged to was not saved. */
  async remove(paths: readonly string[]): Promise<void> {
    await Promise.allSettled(
      paths
        .filter((path) => STORED_PATH_PATTERN.test(path))
        .map((path) => rm(join(this.root, path), { force: true })),
    );
  }

  /** A stored photo, or null when the path is not one we issued or the file is gone. */
  async open(path: string): Promise<{ stream: ReadStream; bytes: number } | null> {
    if (!STORED_PATH_PATTERN.test(path)) return null;
    const file = join(this.root, path);
    try {
      const info = await stat(file);
      return { stream: createReadStream(file), bytes: info.size };
    } catch {
      return null;
    }
  }
}
