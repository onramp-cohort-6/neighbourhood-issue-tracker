import { Inject, Injectable } from '@nestjs/common';
import { LOGO_MAX_BYTES, type Branding, type UpdateBrandingBody } from '@nit/shared';
import { AppError } from '../../common/errors/app-error.js';
import type { ValidatedPhoto } from '../../common/upload/photo-files.pipe.js';
import { MediaUrlSigner } from '../../infra/storage/media-url-signer.js';
import { PhotoStorage } from '../../infra/storage/photo-storage.js';
import {
  BrandingRepository,
  type BrandingOwner,
  type StoredBranding,
} from './branding.repository.js';

const notFound = () => new AppError('NOT_FOUND', 'Municipality not found');

/**
 * LOGO AND COLOUR
 *
 * A municipality's manager sets its branding, the platform admin sets the platform's.
 * Both go through here; only who the owner is differs.
 */
@Injectable()
export class BrandingService {
  constructor(
    @Inject(BrandingRepository) private readonly repo: BrandingRepository,
    @Inject(PhotoStorage) private readonly storage: PhotoStorage,
    @Inject(MediaUrlSigner) private readonly signer: MediaUrlSigner,
  ) {}

  /** What the apps receive: the logo as a signed link, never its storage key. */
  present(stored: StoredBranding): Branding {
    return {
      themeColor: stored.themeColor,
      logoUrl: stored.logoPath ? this.signer.url(stored.logoPath) : null,
    };
  }

  async get(owner: BrandingOwner): Promise<Branding> {
    return this.present(await this.current(owner));
  }

  async setColor(owner: BrandingOwner, body: UpdateBrandingBody): Promise<Branding> {
    const current = await this.current(owner);
    await this.repo.save(owner, { themeColor: body.themeColor });
    return this.present({ ...current, themeColor: body.themeColor });
  }

  async setLogo(owner: BrandingOwner, logo: ValidatedPhoto): Promise<Branding> {
    if (logo.bytes.length > LOGO_MAX_BYTES) {
      throw new AppError('FILE_TOO_LARGE', 'The logo is over the size limit', {
        maxBytes: LOGO_MAX_BYTES,
      });
    }
    const current = await this.current(owner);
    const saved = await this.storage.saveLogo(
      owner === 'platform' ? 'platform' : owner.municipalityId,
      logo,
    );
    try {
      await this.repo.save(owner, { logoPath: saved.path });
    } catch (error) {
      await this.storage.remove([saved.path]);
      throw error;
    }
    if (current.logoPath) await this.storage.remove([current.logoPath]);
    return this.present({ ...current, logoPath: saved.path });
  }

  async removeLogo(owner: BrandingOwner): Promise<Branding> {
    const current = await this.current(owner);
    if (current.logoPath) {
      await this.repo.save(owner, { logoPath: null });
      await this.storage.remove([current.logoPath]);
    }
    return this.present({ ...current, logoPath: null });
  }

  private async current(owner: BrandingOwner): Promise<StoredBranding> {
    const found = await this.repo.find(owner);
    if (!found) throw notFound();
    return found;
  }
}
