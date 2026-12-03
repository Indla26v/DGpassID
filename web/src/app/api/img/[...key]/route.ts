import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/session-helper';
import { readStoredImage } from '@/lib/photo-storage';

/**
 * Stored photo / signature served from the app's own domain. Some networks' DNS cannot resolve the storage host, so
 * the browser no longer loads images from it directly. Signed-in users only; files are named by content hash and
 * never change, so the browser keeps them for a year.
 */
export async function GET(req: Request, { params }: { params: Promise<{ key: string[] }> }) {
  const user = await getAuthenticatedUser(req);
  if (!user) return new NextResponse('Sign in to view this image.', { status: 401 });
  const key = (await params).key.join('/');
  if (!/^passes\/[0-9a-f]{2}\/[0-9a-f]{64}\.(?:jpg|png|webp)$/.test(key)) return new NextResponse('Not found.', { status: 404 });
  const image = await readStoredImage(key);
  if (!image) return new NextResponse('Not found.', { status: 404 });
  return new NextResponse(new Uint8Array(image.bytes), {
    headers: { 'Content-Type': image.type, 'Cache-Control': 'private, max-age=31536000, immutable' },
  });
}
