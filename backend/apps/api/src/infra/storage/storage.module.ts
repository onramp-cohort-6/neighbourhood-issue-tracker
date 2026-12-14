import { Global, Module } from '@nestjs/common';
import { MediaUrlSigner } from './media-url-signer.js';
import { PhotoStorage } from './photo-storage.js';

@Global()
@Module({
  providers: [PhotoStorage, MediaUrlSigner],
  exports: [PhotoStorage, MediaUrlSigner],
})
export class StorageModule {}
