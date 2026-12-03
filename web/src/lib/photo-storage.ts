/**
 * Pass photos and authority / cardholder signatures in Neon Object Storage (S3-compatible).
 *
 * The database keeps a short reference `neon:<key>`; the browser loads it from the app at /api/img/<key> (some
 * networks' DNS cannot resolve the storage host, so direct signed storage links did not load there). Photos are stored exactly as
 * uploaded (same bytes, resolution and format).
 *
 * Without the PHOTO_S3_* settings (e.g. local development) photos stay inline in the database as before.
 */
import crypto from 'node:crypto';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

export const STORED_PHOTO_PREFIX = 'neon:';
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
export const IMAGE_ROUTE = '/api/img/';

function referenceFromLink(value: string): string | null {
  if (value.startsWith(IMAGE_ROUTE)) {
    const key = value.slice(IMAGE_ROUTE.length).split('?')[0];
    return /^passes\/[0-9a-f]{2}\/[0-9a-f]{64}\.(?:jpg|png|webp)$/.test(key) ? `${STORED_PHOTO_PREFIX}${key}` : null;
  }
  const config = storage();
  if (!config || !value.startsWith(`${config.endpoint}/${config.bucket}/`)) return null;
  try {
    const key = decodeURIComponent(new URL(value).pathname.slice(config.bucket.length + 2));
    return key.startsWith('passes/') ? `${STORED_PHOTO_PREFIX}${key}` : null;
  } catch {
    return null;
  }
}

/** True for a photo link this app handed out (/api/img/<key> or an older signed storage link), sent back on save. */
export const isAppPhotoLink = (value: string): boolean => referenceFromLink(value.trim()) !== null;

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

/** Browser-loadable link for a stored photo (served by the app at /api/img/<key>); other values are returned unchanged. */
export async function photoLink<T extends string | null | undefined>(value: T): Promise<T | string> {
  if (!isStoredPhoto(value) || !storage()) return value;
  return `${IMAGE_ROUTE}${value.slice(STORED_PHOTO_PREFIX.length)}`;
}

/** The stored file's bytes and type, or null when it cannot be read. */
export async function readStoredImage(key: string): Promise<{ bytes: Buffer; type: string } | null> {
  const config = storage();
  if (!config) return null;
  try {
    const object = await config.client.send(new GetObjectCommand({ Bucket: config.bucket, Key: key }));
    const bytes = Buffer.from(await object.Body!.transformToByteArray());
    return { bytes, type: object.ContentType || (key.endsWith('.png') ? 'image/png' : key.endsWith('.webp') ? 'image/webp' : 'image/jpeg') };
  } catch (error) {
    console.error('Could not read a stored image', error);
    return null;
  }
}

/** Image fields of a pass record that may hold a `neon:` reference. */
const IMAGE_FIELDS = ['photo_url', 'authority_signature_url', 'cardholder_signature_url'] as const;
type ImageRow = { photo_url?: string | null; authority_signature_url?: string | null; cardholder_signature_url?: string | null };

/**
 * Replaces the stored photo and signatures on each row with browser-loadable links, so responses carry a short link
 * instead of the image and the browser caches the image itself.
 */
export async function withPhotoLinks<T extends ImageRow>(rows: T[]): Promise<T[]> {
  if (!storage() || !rows.some(row => IMAGE_FIELDS.some(field => isStoredPhoto(row[field])))) return rows;
  return Promise.all(rows.map(async row => {
    if (!IMAGE_FIELDS.some(field => isStoredPhoto(row[field]))) return row;
    const next = { ...row };
    for (const field of IMAGE_FIELDS) {
      if (isStoredPhoto(row[field])) (next as ImageRow)[field] = await photoLink(row[field]);
    }
    return next;
  }));
}

/**
 * The image itself as a `data:` URL, for places that draw it rather than show it: the signature editor (redraws the
 * source on a canvas) and server-built PDFs. Inline values and links come back unchanged; null when it cannot be read.
 */
export async function storedImageDataUrl(value: string | null | undefined): Promise<string | null> {
  if (!value) return null;
  const reference = isStoredPhoto(value) ? value : referenceFromLink(value);
  if (!reference) return value;
  const config = storage();
  if (!config) return null;
  const hit = dataCache.get(reference);
  if (hit) return hit;
  try {
    const object = await config.client.send(new GetObjectCommand({ Bucket: config.bucket, Key: reference.slice(STORED_PHOTO_PREFIX.length) }));
    const bytes = Buffer.from(await object.Body!.transformToByteArray());
    const type = object.ContentType || (reference.endsWith('.png') ? 'image/png' : 'image/jpeg');
    const url = `data:${type};base64,${bytes.toString('base64')}`;
    if (dataCache.size > 50) dataCache.clear();
    dataCache.set(reference, url);
    return url;
  } catch (error) {
    console.error('Could not read a stored image', error);
    return null;
  }
}
// Signatures are few and their files never change (named by content hash), so they can be kept.
const dataCache = new Map<string, string>();

export async function withPhotoLink<T extends ImageRow>(row: T): Promise<T>;
export async function withPhotoLink<T extends ImageRow>(row: T | null): Promise<T | null>;
export async function withPhotoLink<T extends ImageRow>(row: T | null): Promise<T | null> {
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
