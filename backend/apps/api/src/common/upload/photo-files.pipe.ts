import type { PipeTransform } from '@nestjs/common';
import { PHOTO_CONTENT_TYPES, REPORT_PHOTO_MAX_COUNT, type PhotoContentType } from '@nit/shared';
import { detectImageType } from '../../infra/storage/image-type.js';
import { stripMetadata } from '../../infra/storage/strip-metadata.js';
import { AppError } from '../errors/app-error.js';
import { PHOTOS_FIELD } from './photo-upload.interceptor.js';

export interface ValidatedPhoto {
  bytes: Buffer;
  contentType: PhotoContentType;
}

/**
 * Checks uploaded photos: how many, and that each really is a JPEG, PNG or WebP by its
 * content. The type comes from the bytes, never from the file name or the client.
 * What it returns has no metadata left: no GPS position, device or owner (stripMetadata).
 *
 *   @UploadedFiles(new PhotoFilesPipe({ min: 1 })) photos: ValidatedPhoto[]
 */
export class PhotoFilesPipe implements PipeTransform<unknown, ValidatedPhoto[]> {
  constructor(private readonly options: { min: number; max?: number }) {}

  transform(value: unknown): ValidatedPhoto[] {
    const files = (Array.isArray(value) ? value : []) as Express.Multer.File[];
    const max = this.options.max ?? REPORT_PHOTO_MAX_COUNT;

    if (files.length < this.options.min) {
      throw countError(
        files.length === 0 ? 'REQUIRED' : 'TOO_SMALL',
        { minimum: this.options.min, inclusive: true, kind: 'array' },
        `At least ${this.options.min} photo(s)`,
      );
    }
    if (files.length > max) {
      throw countError(
        'TOO_BIG',
        { maximum: max, inclusive: true, kind: 'array' },
        `At most ${max} photos`,
      );
    }

    return files.map((file, index) => {
      const contentType = detectImageType(file.buffer);
      if (!contentType) {
        throw new AppError('UNSUPPORTED_FILE_TYPE', `Photo ${index + 1} is not an accepted image`, {
          index,
          accepted: [...PHOTO_CONTENT_TYPES],
        });
      }
      return { bytes: stripMetadata(file.buffer, contentType), contentType };
    });
  }
}

function countError(code: string, params: Record<string, unknown>, message: string): AppError {
  return new AppError('VALIDATION_FAILED', 'Request validation failed', {
    fields: [{ path: PHOTOS_FIELD, code, params, message }],
  });
}
