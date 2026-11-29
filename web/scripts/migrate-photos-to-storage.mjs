// Moves inline pass photos (data: URLs in passes.photo_url) to Neon Object Storage, unchanged byte for byte.
// Same key scheme as src/lib/photo-storage.ts. Safe to re-run: a row is updated only if its photo has not changed
// since it was read.
//
// Run from web/ with the database and storage settings in the environment:
//   DATABASE_URL=... PHOTO_S3_ENDPOINT=... PHOTO_S3_REGION=... PHOTO_S3_ACCESS_KEY_ID=... \
//   PHOTO_S3_SECRET_ACCESS_KEY=... PHOTO_S3_BUCKET=... node scripts/migrate-photos-to-storage.mjs [--dry-run]
import crypto from 'node:crypto';
import pg from 'pg';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

const env = name => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Set ${name}.`);
  return value;
};
const dryRun = process.argv.includes('--dry-run');
const BATCH = 50;
const DATA_URL = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([a-z0-9+/]+=*)$/i;
const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

const bucket = env('PHOTO_S3_BUCKET');
const s3 = new S3Client({
  endpoint: env('PHOTO_S3_ENDPOINT').replace(/\/+$/, ''),
  region: process.env.PHOTO_S3_REGION?.trim() || 'us-east-1',
  credentials: { accessKeyId: env('PHOTO_S3_ACCESS_KEY_ID'), secretAccessKey: env('PHOTO_S3_SECRET_ACCESS_KEY') },
  forcePathStyle: true,
});
const db = new pg.Client({ connectionString: env('DATABASE_URL') });
await db.connect();

const totals = { migrated: 0, skipped: 0, failed: 0, bytes: 0 };
const { rows: [before] } = await db.query(
  "SELECT COUNT(*)::int AS rows, COUNT(*) FILTER (WHERE photo_url LIKE 'data:image/%')::int AS inline FROM passes");
console.log(`passes: ${before.rows}, inline photos: ${before.inline}${dryRun ? ' (dry run)' : ''}`);

let lastId = '00000000-0000-0000-0000-000000000000';
for (;;) {
  const { rows } = await db.query(
    "SELECT id, photo_url FROM passes WHERE photo_url LIKE 'data:image/%' AND id > $1 ORDER BY id LIMIT $2", [lastId, BATCH]);
  if (!rows.length) break;
  lastId = rows[rows.length - 1].id;
  for (const row of rows) {
    const match = DATA_URL.exec(row.photo_url.trim());
    if (!match) { totals.skipped++; console.warn(`skip ${row.id}: not a JPEG/PNG/WebP base64 photo`); continue; }
    const contentType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
    const bytes = Buffer.from(match[2], 'base64');
    const hash = crypto.createHash('sha256').update(bytes).digest('hex');
    const key = `passes/${hash.slice(0, 2)}/${hash}.${EXTENSIONS[contentType]}`;
    if (dryRun) { totals.migrated++; totals.bytes += bytes.length; continue; }
    try {
      await s3.send(new PutObjectCommand({
        Bucket: bucket, Key: key, Body: bytes, ContentType: contentType,
        CacheControl: 'private, max-age=31536000, immutable',
      }));
      const res = await db.query('UPDATE passes SET photo_url = $3 WHERE id = $1 AND photo_url = $2', [row.id, row.photo_url, `neon:${key}`]);
      if (res.rowCount) { totals.migrated++; totals.bytes += bytes.length; } else totals.skipped++;
    } catch (error) {
      totals.failed++;
      console.error(`fail ${row.id}: ${error.message}`);
    }
  }
  console.log(`… ${totals.migrated} migrated, ${totals.skipped} skipped, ${totals.failed} failed`);
}

const { rows: [after] } = await db.query(
  "SELECT COUNT(*)::int AS rows, COUNT(*) FILTER (WHERE photo_url LIKE 'data:image/%')::int AS inline, COUNT(*) FILTER (WHERE photo_url LIKE 'neon:%')::int AS stored FROM passes");
console.log(`done: ${totals.migrated} migrated (${(totals.bytes / 1048576).toFixed(1)} MB), ${totals.skipped} skipped, ${totals.failed} failed`);
console.log(`passes: ${after.rows}, inline left: ${after.inline}, in storage: ${after.stored}`);
await db.end();
if (totals.failed) process.exitCode = 1;
