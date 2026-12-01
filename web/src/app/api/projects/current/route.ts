import { createHash } from 'node:crypto';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { resolveProjectScheme } from '@/modules/projects/project-context';

/**
 * The project this login works on, with its scheme (~20 KB). Sent with an ETag: when the browser's copy is still the
 * same (the scheme only changes when it is edited) the answer is a body-less 304.
 */
export async function GET(req: Request) {
  const auth = await authorizeRequest(req);
  if (auth.errorResponse) return auth.errorResponse;
  const scheme = await resolveProjectScheme(req, auth.user);
  const body = JSON.stringify({ scheme });
  const etag = `"${createHash('sha256').update(body).digest('base64url').slice(0, 32)}"`;
  const headers = { 'Cache-Control': 'private, no-cache', ETag: etag, Vary: 'Cookie' };
  if (req.headers.get('if-none-match')?.split(',').some(tag => tag.trim() === etag)) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(body, { headers: { ...headers, 'Content-Type': 'application/json' } });
}
