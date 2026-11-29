/**
 * Pass photos in Neon Object Storage (S3-compatible).
 *
 * The database keeps a short reference `neon:<key>`; the browser loads the photo straight from storage through a
 * short-lived signed link, so photo bytes do not pass through the app's server functions. Photos are stored exactly as
 * uploaded (same bytes, resolution and format).
 *
 * Without the PHOTO_S3_* settings (e.g. local development) photos stay inline in the database as before.
 */
import crypto from 'node:crypto';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export const STORED_PHOTO_PREFIX = 'neon:';
const LINK_SECONDS = 60 * 60;
const DATA_URL = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([a-z0-9+/]+=*)$/i;
const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

interface StorageConfig { client: S3Client; bucket: string; endpoint: string }
let cached: StorageConfig | null | undefined;

function storage(): StorageConfig | null {
  if (cached !== undefined) return cached;
  const endpoint = process.env.PHOTO_S3_ENDPOINT?.trim().replace(/\/+$/, '');
  const accessKeyId = process.env.PHOTO_S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.PHOTO_S3_SECRET_ACCESS_KEY?.trim();
  const bucket = process.env.PHOTO_S3_BUCKET?.trim();
  cached = endpoint && accessKeyId && secretAccessKey && bucket
    ? {
        client: new S3Client({
          endpoint,
          region: process.env.PHOTO_S3_REGION?.trim() || 'us-east-1',
          credentials: { accessKeyId, secretAccessKey },
          forcePathStyle: true,
        }),
        bucket,
        endpoint,
      }
    : null;
  return cached;
}

export const photoStorageEnabled = () => storage() !== null;
export const isStoredPhoto = (value: unknown): value is string =>
  typeof value === 'string' && value.startsWith(STORED_PHOTO_PREFIX);

/**
 * A signed link this app handed out earlier, sent back unchanged (e.g. a form saved without a new photo).
 * Returns the `neon:` reference it points to, or null.
 */
function referenceFromLink(value: string): string | null {
  const config = storage();
  if (!config || !value.startsWith(`${config.endpoint}/${config.bucket}/`)) return null;
  try {
    const key = decodeURIComponent(new URL(value).pathname.slice(config.bucket.length + 2));
    return key.startsWith('passes/') ? `${STORED_PHOTO_PREFIX}${key}` : null;
  } catch {
    return null;
  }
}

/**
 * Value to save in `photo_url`. Inline photos are uploaded to storage (original bytes), links this app signed are
 * turned back into their reference; anything else (http / Drive links, blanks) is returned unchanged.
 */
export async function toStoredPhoto(value: unknown): Promise<unknown> {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  const fromLink = referenceFromLink(trimmed);
  if (fromLink) return fromLink;
  const config = storage();
  const match = config ? DATA_URL.exec(trimmed) : null;
  if (!config || !match) return value;
  const contentType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const bytes = Buffer.from(match[2], 'base64');
  const hash = crypto.createHash('sha256').update(bytes).digest('hex');
  const key = `passes/${hash.slice(0, 2)}/${hash}.${EXTENSIONS[contentType]}`;
  await config.client.send(new PutObjectCommand({
    Bucket: config.bucket,
    Key: key,
    Body: bytes,
    ContentType: contentType,
    CacheControl: 'private, max-age=31536000, immutable',
  }));
  return `${STORED_PHOTO_PREFIX}${key}`;
}

/** Signed links are reused for most of their life so the browser can cache the photo. */
const linkCache = new Map<string, { url: string; expires: number }>();

/** Browser-loadable link for a stored photo (signed, valid 1 hour); other values are returned unchanged. */
export async function photoLink<T extends string | null | undefined>(value: T): Promise<T | string> {
  if (!isStoredPhoto(value)) return value;
  const config = storage();
  if (!config) return value;
  const now = Date.now();
  const hit = linkCache.get(value);
  if (hit && hit.expires - now > 20 * 60 * 1000) return hit.url;
  const url = await getSignedUrl(config.client,
    new GetObjectCommand({ Bucket: config.bucket, Key: value.slice(STORED_PHOTO_PREFIX.length) }),
    { expiresIn: LINK_SECONDS });
  if (linkCache.size > 20_000) linkCache.clear();
  linkCache.set(value, { url, expires: now + LINK_SECONDS * 1000 });
  return url;
}

/** Replaces `photo_url` on each row with a browser-loadable link. */
export async function withPhotoLinks<T extends { photo_url?: string | null }>(rows: T[]): Promise<T[]> {
  if (!storage() || !rows.some(row => isStoredPhoto(row.photo_url))) return rows;
  return Promise.all(rows.map(async row =>
    isStoredPhoto(row.photo_url) ? { ...row, photo_url: await photoLink(row.photo_url) } : row));
}

export async function withPhotoLink<T extends { photo_url?: string | null }>(row: T): Promise<T>;
export async function withPhotoLink<T extends { photo_url?: string | null }>(row: T | null): Promise<T | null>;
export async function withPhotoLink<T extends { photo_url?: string | null }>(row: T | null): Promise<T | null> {
  return row ? (await withPhotoLinks([row]))[0] : row;
}

/** Removes a stored photo. Never throws: a leftover file only costs a little storage. */
export async function deleteStoredPhoto(value: unknown): Promise<void> {
  const config = storage();
  if (!config || !isStoredPhoto(value)) return;
  try {
    await config.client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: value.slice(STORED_PHOTO_PREFIX.length) }));
  } catch (error) {
    console.error('Could not delete a stored photo', error);
  }
}
