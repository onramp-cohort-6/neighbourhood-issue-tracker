/**
 * photos.js export|import <folder>: copies the photo bucket to a folder, or back. Used by
 * scripts/backup.sh and scripts/restore.sh; works with any S3-compatible storage.
 */
import { loadRootEnv, requireEnv } from '../env.js';
import { exportPhotos, importPhotos } from '../photo-backup.js';
import { createPhotoBucketClient } from '../photo-bucket.js';

loadRootEnv();
const [action, folder] = process.argv.slice(2);
if ((action !== 'export' && action !== 'import') || !folder) {
  throw new Error('Usage: photos.js export|import <folder>');
}
const client = createPhotoBucketClient({
  endpoint: process.env.S3_ENDPOINT || undefined,
  region: process.env.S3_REGION || 'us-east-1',
  accessKeyId: requireEnv('S3_ACCESS_KEY_ID'),
  secretAccessKey: requireEnv('S3_SECRET_ACCESS_KEY'),
});

try {
  const copy = action === 'export' ? exportPhotos : importPhotos;
  const { copied, unchanged } = await copy(client, requireEnv('S3_BUCKET'), folder);
  console.log(`photos: ${copied} copied, ${unchanged} already there`);
} finally {
  client.destroy();
}
