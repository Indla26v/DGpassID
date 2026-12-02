import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { SCOPED_POLICE_ROLES } from '@/core/domain/entities/user.entity';
import { PROJECT_COOKIE_NAME, resolveProjectScheme } from '@/modules/projects/project-context';
import { findProjectRow } from '@/modules/projects/projects.repository';
import { query } from '@/infrastructure/db/pool';

/**
 * The project this login works on, with its scheme (~20 KB); admins also get the projects they can switch to.
 * Sent with an ETag: when the browser's copy is still the same the answer is a body-less 304.
 */
export async function GET(req: Request) {
  const auth = await authorizeRequest(req);
  if (auth.errorResponse) return auth.errorResponse;
  const scheme = await resolveProjectScheme(req, auth.user);
  // Logins bound to a project (zone / sector, project admins) stay in it.
  const canSwitch = auth.user.projectId == null && !SCOPED_POLICE_ROLES.includes(auth.user.role);
  const projects = canSwitch
    ? (await query<{ id: number; name: string; status: string }>(
        `SELECT id, name, status FROM projects ORDER BY (status = 'ONGOING') DESC, created_at DESC, id DESC`)).rows
    : [];
  const body = JSON.stringify({ scheme, projects, canSwitch });
  const etag = `"${createHash('sha256').update(body).digest('base64url').slice(0, 32)}"`;
  const headers = { 'Cache-Control': 'private, no-cache', ETag: etag, Vary: 'Cookie' };
  if (req.headers.get('if-none-match')?.split(',').some(tag => tag.trim() === etag)) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(body, { headers: { ...headers, 'Content-Type': 'application/json' } });
}

/** Admin: open another project (remembered in a cookie for this browser). */
export async function PUT(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN', 'PRINT_TEAM']);
  if (auth.errorResponse) return auth.errorResponse;
  if (auth.user.projectId != null) return NextResponse.json({ error: 'This login works on its own project only.' }, { status: 403 });
  const body = await req.json().catch(() => null);
  const id = Number(body?.id);
  if (!Number.isInteger(id) || id <= 0 || !(await findProjectRow(id))) {
    return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  }
  const response = NextResponse.json({ ok: true });
  response.cookies.set(PROJECT_COOKIE_NAME, String(id), {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 24 * 365,
  });
  return response;
}
