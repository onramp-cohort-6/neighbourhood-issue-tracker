/**
 * pnpm db:bucket: creates the photo bucket if it is missing. The API only creates it on
 * its own outside production; in production this runs once with the migrations, before
 * the API and the worker start. Safe to run again.
 */
import { CreateBucketCommand, HeadBucketCommand, NotFound } from '@aws-sdk/client-s3';
import { loadRootEnv, requireEnv } from '../env.js';
import { createPhotoBucketClient } from '../photo-bucket.js';

loadRootEnv();
const bucket = requireEnv('S3_BUCKET');
const client = createPhotoBucketClient({
  endpoint: process.env.S3_ENDPOINT || undefined,
  region: process.env.S3_REGION || 'us-east-1',
  accessKeyId: requireEnv('S3_ACCESS_KEY_ID'),
  secretAccessKey: requireEnv('S3_SECRET_ACCESS_KEY'),
});

try {
  try {
    await client.send(new HeadBucketCommand({ Bucket: bucket }));
    console.log(`bucket "${bucket}": exists`);
  } catch (error) {
    if (!(error instanceof NotFound)) throw error;
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
    console.log(`bucket "${bucket}": created`);
  }
} finally {
  client.destroy();
}
