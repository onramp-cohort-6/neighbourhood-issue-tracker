import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  PHOTO_FOLDERS,
  STORED_PATH_PATTERN,
  contentTypeOfPath,
  stripMetadata,
  thumbnailPathOf,
} from '@nit/db';
import { PhotoBucket } from './photo-bucket.service.js';
import { resizePhoto } from './resize-photo.js';

export type PhotoOutcome = 'processed' | 'already_done' | 'gone' | 'unreadable';

/**
 * Makes a stored photo light: at most 2048 px, no metadata, and a thumbnail beside it.
 *
 * The thumbnail is written last, so it also marks the photo as done. Safe to repeat: a
 * run that stopped half way is done again, and a finished photo is never recompressed.
 */
@Injectable()
export class PhotoProcessingService {
  private readonly logger = new Logger(PhotoProcessingService.name);

  constructor(@Inject(PhotoBucket) private readonly bucket: PhotoBucket) {}

  async process(path: string): Promise<PhotoOutcome> {
    const contentType = contentTypeOfPath(path);
    const thumbnailPath = thumbnailPathOf(path);
    if (await this.bucket.exists(thumbnailPath)) return 'already_done';
    const stored = await this.bucket.read(path);
    if (!stored) return 'gone';

    // Uploads are stripped by the API; photos stored before it did that are cleaned here.
    const clean = stripMetadata(stored, contentType);
    let photo = clean;
    // Empty: "tried, not readable". The API then serves the photo itself.
    let thumbnail: Buffer = Buffer.alloc(0);
    try {
      ({ photo, thumbnail } = await resizePhoto(clean, contentType));
    } catch (error) {
      this.logger.warn(`${path} cannot be resized: ${String(error)}`);
    }
    if (!photo.equals(stored)) await this.bucket.write(path, photo, contentType);
    await this.bucket.write(thumbnailPath, thumbnail, 'image/webp');
    return thumbnail.length > 0 ? 'processed' : 'unreadable';
  }

  /** Photos without a thumbnail: their job was lost, or they are older than this feature. */
  async *findUnprocessed(
    prefixes: readonly string[] = PHOTO_FOLDERS.map((folder) => `${folder}/`),
  ): AsyncGenerator<string[]> {
    for (const prefix of prefixes) {
      for await (const page of this.bucket.pages(prefix)) {
        // A pair split over two pages is listed too; its job finds nothing left to do.
        const keys = new Set(page.map(({ key }) => key));
        const missing = [...keys].filter(
          (key) => STORED_PATH_PATTERN.test(key) && !keys.has(thumbnailPathOf(key)),
        );
        if (missing.length > 0) yield missing;
      }
    }
  }
}
