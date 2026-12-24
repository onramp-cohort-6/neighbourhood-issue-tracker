import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  PHOTO_FOLDERS,
  STORED_PATH_PATTERN,
  TenantDbProvider,
  inArray,
  mainSchema,
  municipalitySchema,
  photoPathOf,
  sql,
  type MainDb,
} from '@nit/db';
import { MUNICIPALITY_STATUSES, hoursFromNow } from '@nit/shared';
import { MAIN_DB } from '../infra/infra.module.js';
import { PhotoBucket } from './photo-bucket.service.js';

const { municipality } = mainSchema;
const { issueMedia } = municipalitySchema;

/** A photo younger than this may belong to a report still being saved: never touched. */
export const ORPHAN_PHOTO_GRACE_HOURS = 24;

/**
 * Deletes photos nothing points to: left behind when a report or resolution failed to
 * save and the API's immediate cleanup failed too. A photo is kept while any report
 * (main database) or issue (any municipality database) refers to its key. If a
 * municipality database cannot be read, the job fails and deletes nothing for that page:
 * keeping an orphan is always better than deleting a photo someone needs. A thumbnail
 * goes and stays with its photo.
 */
@Injectable()
export class OrphanPhotosService {
  private readonly logger = new Logger(OrphanPhotosService.name);

  constructor(
    @Inject(PhotoBucket) private readonly bucket: PhotoBucket,
    @Inject(MAIN_DB) private readonly mainDb: MainDb,
    @Inject(TenantDbProvider) private readonly tenants: TenantDbProvider,
  ) {}

  /**
   * Returns how many photos were deleted. `prefixes` narrows the sweep (tests use a
   * folder of their own so they never touch other photos).
   */
  async sweep(options: { olderThan?: Date; prefixes?: readonly string[] } = {}): Promise<number> {
    const olderThan = options.olderThan ?? hoursFromNow(-ORPHAN_PHOTO_GRACE_HOURS);
    const prefixes = options.prefixes ?? PHOTO_FOLDERS.map((folder) => `${folder}/`);
    let removed = 0;
    for (const prefix of prefixes) {
      for await (const page of this.bucket.pages(prefix)) {
        const candidates = page
          .filter(({ key, modifiedAt }) => {
            return modifiedAt < olderThan && STORED_PATH_PATTERN.test(photoPathOf(key));
          })
          .map(({ key }) => key);
        removed += await this.removeUnreferenced(candidates);
      }
    }
    if (removed > 0) this.logger.log(`Deleted ${removed} orphaned photo(s)`);
    return removed;
  }

  private async removeUnreferenced(keys: string[]): Promise<number> {
    if (keys.length === 0) return 0;
    const referenced = await this.referenced([...new Set(keys.map(photoPathOf))]);
    const orphans = keys.filter((key) => !referenced.has(photoPathOf(key)));
    if (orphans.length === 0) return 0;
    await this.bucket.remove(orphans);
    return orphans.filter((key) => photoPathOf(key) === key).length;
  }

  /** The keys, among these, that a report or an issue still points to. */
  private async referenced(keys: string[]): Promise<Set<string>> {
    const found = new Set<string>();
    const keyList = sql.join(
      keys.map((key) => sql`${key}`),
      sql`, `,
    );
    const fromReports = await this.mainDb.execute<{ path: string }>(
      sql`select photo->>'path' as path
          from report, jsonb_array_elements(report.photos) as photo
          where photo->>'path' in (${keyList})`,
    );
    for (const row of fromReports.rows) found.add(row.path);

    // Every municipality, whatever its status: a suspended one still owns its photos.
    const municipalities = await this.mainDb.select({ id: municipality.id }).from(municipality);
    for (const { id } of municipalities) {
      const db = await this.tenants.forMunicipality(id, MUNICIPALITY_STATUSES);
      const rows = await db
        .select({ path: issueMedia.path })
        .from(issueMedia)
        .where(inArray(issueMedia.path, keys));
      for (const row of rows) found.add(row.path);
    }
    return found;
  }
}
