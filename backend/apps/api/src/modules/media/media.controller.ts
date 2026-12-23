import { Controller, Get, Inject, Param, Query, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { ApiDoc } from '../../common/docs/api-doc.decorator.js';
import { AppError } from '../../common/errors/app-error.js';
import { MediaUrlSigner } from '../../infra/storage/media-url-signer.js';
import { PhotoStorage } from '../../infra/storage/photo-storage.js';

const CONTENT_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

const signatureQuerySchema = z.object({
  exp: z.string().describe('Expiry, part of the signed link.'),
  sig: z.string().describe('Signature, part of the signed link.'),
});

const notFound = () => new AppError('NOT_FOUND', 'Photo not found or link expired');

@ApiTags('media')
@Controller('media')
export class MediaController {
  constructor(
    @Inject(PhotoStorage) private readonly storage: PhotoStorage,
    @Inject(MediaUrlSigner) private readonly signer: MediaUrlSigner,
  ) {}

  @Get('*path')
  @ApiDoc({
    summary: 'A photo, by signed link',
    description:
      'Serves a photo. The link comes from the API (the `url` of an issue photo) and works for one hour.',
    whenToUse:
      'Never build this URL yourself: use the `url` the API returned, as-is, in an <img> tag. When it expires, reload the issue to get a fresh one.',
    usedBy: ['staff-dashboard', 'admin-dashboard'],
    access: 'public',
    query: signatureQuerySchema,
    response: {
      description: 'The image bytes, with its content type.',
      schema: z.string().describe('Binary image.'),
    },
    errors: [{ code: 'NOT_FOUND', when: 'Unknown photo, a tampered link, or the link expired.' }],
    notes: ['Responses are cacheable by the browser for the life of the link, never by proxies.'],
  })
  async serve(
    @Param('path') segments: string | string[],
    @Query('exp') exp: unknown,
    @Query('sig') sig: unknown,
    @Res() response: Response,
  ): Promise<void> {
    const path = Array.isArray(segments) ? segments.join('/') : segments;
    if (!this.signer.verify(path, exp, sig)) throw notFound();
    const file = await this.storage.open(path);
    if (!file) throw notFound();
    // The client left while storage was answering: the close event has already fired.
    if (response.destroyed) {
      file.stream.destroy();
      return;
    }

    const secondsLeft = Math.max(0, Number(exp) - Math.floor(Date.now() / 1000));
    response.setHeader(
      'Content-Type',
      CONTENT_TYPES[path.split('.').pop() ?? ''] ?? 'application/octet-stream',
    );
    response.setHeader('Content-Length', String(file.bytes));
    response.setHeader('Cache-Control', `private, max-age=${secondsLeft}, immutable`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    // The dashboards and apps run on other origins; helmet's same-origin default would
    // make browsers refuse the image. The signed link is what protects the photo.
    response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    // Streamed from the bucket; a client that leaves early frees the storage connection.
    file.stream.on('error', () => response.destroy());
    response.on('close', () => file.stream.destroy());
    file.stream.pipe(response);
  }
}
