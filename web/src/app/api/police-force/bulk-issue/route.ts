import { NextResponse } from 'next/server';
import { services } from '@/core/services/service-container';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { withProject } from '@/modules/projects/project-context';

/**
 * Bulk issue (hand over) printed police badges matching the Directory filters.
 * POST { filters: { search, police_zone, police_sector, police_rank, police_district }, dryRun } -> { count }
 * Only printed, not yet issued badges are issued; zone / sector logins only reach their own officers.
 */
async function handlePOST(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN', 'POLICE_PRINT', 'BANDOBAST_OFFICER']);
  if (auth.errorResponse) return auth.errorResponse;
  const body = await req.json().catch(() => null);
  const f = body?.filters && typeof body.filters === 'object' ? body.filters as Record<string, unknown> : {};
  const text = (key: string) => (typeof f[key] === 'string' && (f[key] as string).trim() ? (f[key] as string).trim().slice(0, 200) : undefined);
  const options = {
    passType: 'POLICE_FORCE',
    search: text('search'),
    policeZone: text('police_zone'),
    policeSector: text('police_sector'),
    policeRank: text('police_rank'),
    policeDistrict: text('police_district'),
    limit: 5000,
    offset: 0,
  };
  try {
    const result = await services.passRepository.bulkIssuePolicePasses(options, auth.user, body?.dryRun === true);
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message.includes('read-only')) return NextResponse.json({ error: message }, { status: 409 });
    console.error('Bulk issue error:', error);
    return NextResponse.json({ error: 'Could not issue the badges. Try again.' }, { status: 500 });
  }
}

export const POST = withProject(handlePOST);
