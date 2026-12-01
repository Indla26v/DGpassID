// Moves inline signature images (data: URLs) to Neon Object Storage, unchanged byte for byte, so pass records and
// badge previews carry a short reference / link instead of a ~20 KB image. Same key scheme as src/lib/photo-storage.ts
// (named by content hash, so one office signature shared by thousands of passes is stored once).
//
// Covers: pass_offices.signature_url (+ signature_preset.sourceUrl), conference_configs authority_signature_url
// (+ authority_signature_preset.sourceUrl), zone_signatures.signature_url (+ preset.sourceUrl), and the snapshots on
// passes (authority_signature_url, cardholder_signature_url).
//
// The passes trigger snapshot_office_signature keeps a pass's signature snapshot from changing; it is switched off only
// inside the one transaction that swaps each inline value for its reference (the image itself is identical).
// Safe to re-run: only values still inline are touched.
//
// Run from web/ with the database and storage settings in the environment:
//   DATABASE_URL=... PHOTO_S3_ENDPOINT=... PHOTO_S3_REGION=... PHOTO_S3_ACCESS_KEY_ID=... \
//   PHOTO_S3_SECRET_ACCESS_KEY=... PHOTO_S3_BUCKET=... node scripts/migrate-signatures-to-storage.mjs [--dry-run]
import crypto from 'node:crypto';
import pg from 'pg';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

const env = name => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Set ${name}.`);
  return value;
};
const dryRun = process.argv.includes('--dry-run');
const DATA_URL = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([a-z0-9+/]+=*)$/i;
const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

const db = new pg.Client({ connectionString: env('DATABASE_URL') });
await db.connect();
const s3 = dryRun ? null : new S3Client({
  endpoint: env('PHOTO_S3_ENDPOINT').replace(/\/+$/, ''),
  region: process.env.PHOTO_S3_REGION?.trim() || 'us-east-1',
  credentials: { accessKeyId: env('PHOTO_S3_ACCESS_KEY_ID'), secretAccessKey: env('PHOTO_S3_SECRET_ACCESS_KEY') },
  forcePathStyle: true,
});
const bucket = dryRun ? '' : env('PHOTO_S3_BUCKET');

// Every distinct inline signature image, wherever it is used.
const { rows } = await db.query(`
  SELECT DISTINCT value FROM (
    SELECT signature_url AS value FROM pass_offices
    UNION ALL SELECT signature_preset->>'sourceUrl' FROM pass_offices
    UNION ALL SELECT value FROM conference_configs WHERE key = 'authority_signature_url'
    UNION ALL SELECT value::jsonb->>'sourceUrl' FROM conference_configs WHERE key = 'authority_signature_preset'
    UNION ALL SELECT signature_url FROM zone_signatures
    UNION ALL SELECT preset->>'sourceUrl' FROM zone_signatures
    UNION ALL SELECT authority_signature_url FROM passes
    UNION ALL SELECT cardholder_signature_url FROM passes
  ) AS images WHERE value LIKE 'data:image/%'`);
console.log(`distinct inline signature images: ${rows.length}${dryRun ? ' (dry run)' : ''}`);

const references = new Map();
let bytesTotal = 0;
for (const { value } of rows) {
  const match = DATA_URL.exec(value.trim());
  if (!match) { console.warn('skip: not a JPEG/PNG/WebP base64 image'); continue; }
  const contentType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const bytes = Buffer.from(match[2], 'base64');
  const hash = crypto.createHash('sha256').update(bytes).digest('hex');
  const key = `passes/${hash.slice(0, 2)}/${hash}.${EXTENSIONS[contentType]}`;
  bytesTotal += bytes.length;
  if (!dryRun) {
    await s3.send(new PutObjectCommand({
      Bucket: bucket, Key: key, Body: bytes, ContentType: contentType, CacheControl: 'private, max-age=31536000, immutable',
    }));
  }
  references.set(value, `neon:${key}`);
}
console.log(`${references.size} image files (${(bytesTotal / 1024).toFixed(0)} KB)${dryRun ? ' would be' : ''} stored`);

const counts = {};
const run = async (label, sql, params) => {
  const res = await db.query(sql, params);
  counts[label] = (counts[label] ?? 0) + (res.rowCount ?? 0);
};
await db.query('BEGIN');
try {
  await db.query("SET LOCAL lock_timeout = '10s'");
  await db.query('ALTER TABLE passes DISABLE TRIGGER snapshot_office_signature');
  for (const [inline, reference] of references) {
    await run('pass_offices', 'UPDATE pass_offices SET signature_url = $2 WHERE signature_url = $1', [inline, reference]);
    await run('pass_offices preset', `UPDATE pass_offices SET signature_preset = jsonb_set(signature_preset, '{sourceUrl}', to_jsonb($2::text))
      WHERE signature_preset->>'sourceUrl' = $1`, [inline, reference]);
    await run('conference signature', "UPDATE conference_configs SET value = $2 WHERE key = 'authority_signature_url' AND value = $1", [inline, reference]);
    await run('conference preset', `UPDATE conference_configs SET value = jsonb_set(value::jsonb, '{sourceUrl}', to_jsonb($2::text))::text
      WHERE key = 'authority_signature_preset' AND value::jsonb->>'sourceUrl' = $1`, [inline, reference]);
    await run('zone_signatures', 'UPDATE zone_signatures SET signature_url = $2 WHERE signature_url = $1', [inline, reference]);
    await run('zone_signatures preset', `UPDATE zone_signatures SET preset = jsonb_set(preset, '{sourceUrl}', to_jsonb($2::text))
      WHERE preset->>'sourceUrl' = $1`, [inline, reference]);
    await run('passes authority', 'UPDATE passes SET authority_signature_url = $2 WHERE authority_signature_url = $1', [inline, reference]);
    await run('passes cardholder', 'UPDATE passes SET cardholder_signature_url = $2 WHERE cardholder_signature_url = $1', [inline, reference]);
  }
  await db.query('ALTER TABLE passes ENABLE TRIGGER snapshot_office_signature');
  await db.query(dryRun ? 'ROLLBACK' : 'COMMIT');
} catch (error) {
  await db.query('ROLLBACK');
  console.error(`rolled back: ${error.message}`);
  process.exitCode = 1;
}
console.log(`${dryRun ? 'would update' : 'updated'} rows:`, counts);

const { rows: [left] } = await db.query(`SELECT
  (SELECT COUNT(*) FROM passes WHERE authority_signature_url LIKE 'data:image/%' OR cardholder_signature_url LIKE 'data:image/%')::int AS passes,
  (SELECT COUNT(*) FROM pass_offices WHERE signature_url LIKE 'data:image/%')::int AS offices,
  (SELECT COUNT(*) FROM zone_signatures WHERE signature_url LIKE 'data:image/%')::int AS zone_logins`);
console.log('inline left:', left);
const { rows: [trigger] } = await db.query("SELECT tgenabled FROM pg_trigger WHERE tgname = 'snapshot_office_signature'");
console.log(`snapshot_office_signature trigger: ${trigger?.tgenabled === 'O' ? 'enabled' : `state ${trigger?.tgenabled}`}`);
await db.end();
