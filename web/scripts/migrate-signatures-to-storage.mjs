// Moves inline signature images (data: URLs) to Neon Object Storage, unchanged byte for byte, so pass records and
// badge previews carry a short reference / link instead of a ~20 KB image. Same key scheme as src/lib/photo-storage.ts
// (named by content hash, so one office signature shared by thousands of passes is stored once).
//
// Covers: pass_offices.signature_url (+ signature_preset.sourceUrl), conference_configs authority_signature_url
// (+ authority_signature_preset.sourceUrl), zone_signatures.signature_url (+ preset.sourceUrl), and the snapshots on
// passes (authority_signature_url, cardholder_signature_url).
//
// The passes trigger snapshot_office_signature keeps a pass's signature snapshot from changing; it is switched off only
// inside short per-batch transactions that swap each inline value for its reference (the image itself is identical).
// Batches of a few hundred passes keep the table lock to milliseconds, so the live app is not held up; a batch that
// collides with live traffic (deadlock / lock timeout) is retried. Safe to re-run: only values still inline are touched.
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
const add = (label, res) => { counts[label] = (counts[label] ?? 0) + (res.rowCount ?? 0); };
const RETRY = new Set(['40P01', '55P03', '40001']);
/** One short transaction (rolled back on a dry run), retried when it collides with live traffic. */
async function inTransaction(work) {
  for (let attempt = 1; ; attempt++) {
    const before = { ...counts };
    try {
      await db.query('BEGIN');
      await db.query("SET LOCAL lock_timeout = '3s'");
      await work();
      await db.query(dryRun ? 'ROLLBACK' : 'COMMIT');
      return;
    } catch (error) {
      await db.query('ROLLBACK').catch(() => undefined);
      Object.keys(counts).forEach(key => { counts[key] = before[key] ?? 0; });
      if (!RETRY.has(error.code) || attempt >= 8) throw error;
      await new Promise(resolve => setTimeout(resolve, 300 * attempt));
    }
  }
}

// Byte-for-byte match through a short fingerprint, so the database never sends the images back.
const byHash = Object.fromEntries([...references].map(([inline, reference]) => [crypto.createHash('md5').update(inline, 'utf8').digest('hex'), reference]));
try {
  // Settings: offices, SP signature, zone logins (small tables, one transaction).
  await inTransaction(async () => {
    for (const [inline, reference] of references) {
      add('pass_offices', await db.query('UPDATE pass_offices SET signature_url = $2 WHERE signature_url = $1', [inline, reference]));
      add('pass_offices preset', await db.query(`UPDATE pass_offices SET signature_preset = jsonb_set(signature_preset, '{sourceUrl}', to_jsonb($2::text))
        WHERE signature_preset->>'sourceUrl' = $1`, [inline, reference]));
      add('conference signature', await db.query("UPDATE conference_configs SET value = $2 WHERE key = 'authority_signature_url' AND value = $1", [inline, reference]));
      add('conference preset', await db.query(`UPDATE conference_configs SET value = jsonb_set(value::jsonb, '{sourceUrl}', to_jsonb($2::text))::text
        WHERE key = 'authority_signature_preset' AND value::jsonb->>'sourceUrl' = $1`, [inline, reference]));
      add('zone_signatures', await db.query('UPDATE zone_signatures SET signature_url = $2 WHERE signature_url = $1', [inline, reference]));
      add('zone_signatures preset', await db.query(`UPDATE zone_signatures SET preset = jsonb_set(preset, '{sourceUrl}', to_jsonb($2::text))
        WHERE preset->>'sourceUrl' = $1`, [inline, reference]));
    }
  });

  // Passes, a few hundred at a time.
  const { rows: ids } = await db.query(`SELECT id FROM passes
    WHERE authority_signature_url LIKE 'data:image/%' OR cardholder_signature_url LIKE 'data:image/%' ORDER BY id`);
  const BATCH = 300;
  for (let start = 0; start < ids.length; start += BATCH) {
    const batch = ids.slice(start, start + BATCH).map(row => row.id);
    await inTransaction(async () => {
      await db.query('ALTER TABLE passes DISABLE TRIGGER snapshot_office_signature');
      add('passes authority', await db.query(`UPDATE passes p SET authority_signature_url = m.ref
        FROM jsonb_each_text($2::jsonb) AS m(h, ref) WHERE p.id = ANY($1::uuid[]) AND md5(p.authority_signature_url) = m.h`, [batch, JSON.stringify(byHash)]));
      add('passes cardholder', await db.query(`UPDATE passes p SET cardholder_signature_url = m.ref
        FROM jsonb_each_text($2::jsonb) AS m(h, ref) WHERE p.id = ANY($1::uuid[]) AND md5(p.cardholder_signature_url) = m.h`, [batch, JSON.stringify(byHash)]));
      await db.query('ALTER TABLE passes ENABLE TRIGGER snapshot_office_signature');
    });
    process.stdout.write(`\r… passes ${Math.min(start + BATCH, ids.length)} of ${ids.length}`);
  }
  if (ids.length) process.stdout.write('\n');
} catch (error) {
  console.error(`stopped: ${error.message} (finished batches are kept; run again to continue)`);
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
