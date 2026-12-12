import { Module } from '@nestjs/common';
import { MediaController } from './media.controller.js';

/** Serves stored photos through signed, expiring links. */
@Module({ controllers: [MediaController] })
export class MediaModule {}
