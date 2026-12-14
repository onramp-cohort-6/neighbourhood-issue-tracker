import { DeleteObjectsCommand, ListObjectsV2Command, type S3Client } from '@aws-sdk/client-s3';
import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import {
  PHOTO_FOLDERS,
  STORED_PATH_PATTERN,
  TenantDbProvider,
  createPhotoBucketClient,
  inArray,
  mainSchema,
  municipalitySchema,
  sql,
  type MainDb,
} from '@nit/db';
import { MUNICIPALITY_STATUSES } from '@nit/shared';
import { ENV, type Env } from '../config/env.js';
import { MAIN_DB } from '../infra/infra.module.js';

const { municipality } = mainSchema;
const { issueMedia } = municipalitySchema;

/** A photo younger than this may belong to a report still being saved: never touched. */
export const ORPHAN_PHOTO_GRACE_HOURS = 24;
const PAGE_SIZE = 1000;

/**
 * Deletes photos nothing points to: left behind when a report or resolution failed to
 * save and the API's immediate cleanup failed too. A photo is kept while any report
 * (main database) or issue (any municipality database) refers to its key. If a
 * municipality database cannot be read, the job fails and deletes nothing for that page:
 * keeping an orphan is always better than deleting a photo someone needs.
 */
@Injectable()
export class OrphanPhotosService implements OnModuleDestroy {
  private readonly logger = new Logger(OrphanPhotosService.name);
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(
    @Inject(ENV) env: Env,
    @Inject(MAIN_DB) private readonly mainDb: MainDb,
    @Inject(TenantDbProvider) private readonly tenants: TenantDbProvider,
  ) {
    this.bucket = env.S3_BUCKET;
    this.client = createPhotoBucketClient({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    });
  }

  onModuleDestroy(): void {
    this.client.destroy();
  }

  /**
   * Returns how many photos were deleted. `prefixes` narrows the sweep (tests use a
   * folder of their own so they never touch other photos).
   */
  async sweep(options: { olderThan?: Date; prefixes?: readonly string[] } = {}): Promise<number> {
    const olderThan =
      options.olderThan ?? new Date(Date.now() - ORPHAN_PHOTO_GRACE_HOURS * 3_600_000);
    const prefixes = options.prefixes ?? PHOTO_FOLDERS.map((folder) => `${folder}/`);
    let removed = 0;
    for (const prefix of prefixes) {
      let continuationToken: string | undefined;
      do {
        const page = await this.client.send(
          new ListObjectsV2Command({
            Bucket: this.bucket,
            Prefix: prefix,
            ContinuationToken: continuationToken,
            MaxKeys: PAGE_SIZE,
          }),
        );
        const candidates = (page.Contents ?? [])
          .filter((object) => object.LastModified && object.LastModified < olderThan)
          .map((object) => object.Key)
          .filter((key): key is string => !!key && STORED_PATH_PATTERN.test(key));
        removed += await this.removeUnreferenced(candidates);
        continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (continuationToken);
    }
    if (removed > 0) this.logger.log(`Deleted ${removed} orphaned photo(s)`);
    return removed;
  }

  private async removeUnreferenced(keys: string[]): Promise<number> {
    if (keys.length === 0) return 0;
    const referenced = await this.referenced(keys);
    const orphans = keys.filter((key) => !referenced.has(key));
    if (orphans.length === 0) return 0;
    const result = await this.client.send(
      new DeleteObjectsCommand({
        Bucket: this.bucket,
        Delete: { Objects: orphans.map((Key) => ({ Key })), Quiet: true },
      }),
    );
    const failed = result.Errors?.length ?? 0;
    if (failed > 0) throw new Error(`Could not delete ${failed} orphaned photo(s)`);
    return orphans.length;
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
