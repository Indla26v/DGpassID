import { NextResponse } from 'next/server';
import { createHash } from 'node:crypto';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { managesAccounts } from '@/core/domain/offices';
import { policeZones } from '@/core/domain/police-zones';
import { isForceCategory } from '@/core/domain/ranks';
import { loadPoliceDashboard } from '@/modules/deployment/dashboard';
import { withProject } from '@/modules/projects/project-context';

/** SP only: Police Force dashboard figures, optionally for one force category and/or one zone. */
async function handleGET(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN'], true);
  if (auth.errorResponse) return auth.errorResponse;
  if (!managesAccounts(auth.user)) {
    return NextResponse.json({ error: 'The Police Force dashboard is restricted to the District SP office.' }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const force = searchParams.get('force') || '';
  const zone = searchParams.get('zone') || '';
  const district = (searchParams.get('district') || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (force && !isForceCategory(force)) return NextResponse.json({ error: 'Choose a force category.' }, { status: 400 });
  if (zone && !policeZones().some(item => item.name === zone)) return NextResponse.json({ error: 'Choose a zone from the scheme.' }, { status: 400 });

  try {
    const dashboard = await loadPoliceDashboard({ force: force || undefined, zone: zone || undefined, district: district || undefined });
    // With an ETag, figures that have not changed since the browser's copy go back as an empty 304.
    const body = JSON.stringify(dashboard);
    const etag = `"${createHash('sha256').update(body).digest('base64url').slice(0, 32)}"`;
    const headers = { 'Cache-Control': 'private, no-cache', ETag: etag, Vary: 'Cookie' };
    if (req.headers.get('if-none-match')?.split(',').some(tag => tag.trim() === etag)) {
      return new Response(null, { status: 304, headers });
    }
    return new Response(body, { headers: { ...headers, 'Content-Type': 'application/json' } });
  } catch (error) {
    console.error('Police dashboard error:', error);
    return NextResponse.json({ error: 'Could not load the dashboard.' }, { status: 500 });
  }
}

export const GET = withProject(handleGET);
